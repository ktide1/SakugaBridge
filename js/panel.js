(function () {
  "use strict";

  var VERSION = "0.5";
  var USER_AGENT = "SakugaBridge/" + VERSION + " (user-initiated After Effects panel)";
  var PAGE_SIZE = 40;
  var IMPORT_LOG_KEY = "sakugabridge.imported";
  var seedPosts = (window.SAKUGA_SEED && window.SAKUGA_SEED.posts) || [];
  var seedById = {};
  seedPosts.forEach(function (post) {
    seedById[post.id] = post;
  });
  var currentPosts = seedPosts.slice();
  var importedPosts = [];
  var selectedAnime = "";
  var tagTypeCache = {};
  var liveState = {
    active: false,
    mode: "latest",
    query: "",
    page: 0,
    nextPage: 1,
    loading: false,
    source: "json",
    requestId: 0
  };
  var inflightDownloads = {};
  var suggestSeq = 0;
  var hoverTimers = new WeakMap();
  var suggestTimer = null;
  var node = loadNode();
  var extensionRoot = getExtensionRoot();
  var cacheDir = node.path ?
    node.path.join(node.os.homedir(), "Documents", "SakugaBridge Media") : "";
  var previewCacheDir = node.path ?
    node.path.join(cacheDir, "Previews") : "";

  var ui = {
    search: document.getElementById("local-search"),
    animeFilter: document.getElementById("anime-filter"),
    sortSelect: document.getElementById("sort-select"),
    fetchSearch: document.getElementById("fetch-search"),
    notice: document.getElementById("notice"),
    noticeText: document.getElementById("notice-text"),
    animeNav: document.getElementById("anime-nav"),
    sections: document.getElementById("sections"),
    pagination: document.getElementById("pagination-controls"),
    previousPage: document.getElementById("previous-page"),
    nextPage: document.getElementById("next-page"),
    pageStatus: document.getElementById("page-status"),
    pageNumber: document.getElementById("page-number"),
    goPage: document.getElementById("go-page"),
    useOffline: document.getElementById("use-offline"),
    empty: document.getElementById("empty-state"),
    emptyHint: document.getElementById("empty-hint"),
    emptySuggestions: document.getElementById("empty-suggestions"),
    count: document.getElementById("result-count"),
    heading: document.getElementById("result-heading"),
    eyebrow: document.getElementById("result-eyebrow"),
    template: document.getElementById("post-card-template"),
    runtime: document.getElementById("runtime-status"),
    openCache: document.getElementById("open-cache"),
    placePlayhead: document.getElementById("place-playhead"),
    importedList: document.getElementById("imported-list"),
    suggestBox: document.getElementById("suggest-box"),
    quickTags: document.getElementById("quick-tags"),
    tagsList: document.getElementById("tags-list"),
    tagFilter: document.getElementById("tag-filter"),
    tagTypeFilter: document.getElementById("tag-type-filter"),
    tagReload: document.getElementById("tag-reload"),
    artistsList: document.getElementById("artists-list"),
    artistFilter: document.getElementById("artist-filter"),
    artistReload: document.getElementById("artist-reload"),
    poolsList: document.getElementById("pools-list"),
    poolFilter: document.getElementById("pool-filter"),
    poolReload: document.getElementById("pool-reload")
  };

  var QUICK_STARTERS = [
    { label: "Latest", query: "" },
    { label: "Top score", query: "order:score" },
    { label: "Effects", query: "effects" },
    { label: "Fighting", query: "fighting" },
    { label: "Impact frames", query: "impact_frames" },
    { label: "Smears", query: "smears" },
    { label: "Background", query: "background_animation" },
    { label: "Mecha", query: "mecha" }
  ];

  function loadNode() {
    if (typeof require !== "function") {
      return {};
    }
    try {
      return {
        fs: require("fs"),
        path: require("path"),
        os: require("os"),
        https: require("https"),
        crypto: require("crypto"),
        url: require("url")
      };
    } catch (_error) {
      return {};
    }
  }

  function getExtensionRoot() {
    if (node.path && typeof __dirname !== "undefined") {
      return node.path.resolve(__dirname, "..");
    }
    var pathname = decodeURIComponent(window.location.pathname || "");
    pathname = pathname.replace(/^\/([A-Za-z]:)/, "$1");
    return pathname.replace(/[\\\/]index\.html$/, "");
  }

  function setNotice(message, state) {
    ui.noticeText.textContent = message;
    ui.notice.classList.remove("error", "success");
    if (state) {
      ui.notice.classList.add(state);
    }
  }

  function formatBytes(bytes) {
    if (!bytes) {
      return "";
    }
    if (bytes < 1024 * 1024) {
      return Math.round(bytes / 1024) + " KB";
    }
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function groupPosts(posts) {
    var groups = {};
    posts.forEach(function (post) {
      var key = post.anime || "Other / Unclassified";
      if (!groups[key]) {
        groups[key] = [];
      }
      groups[key].push(post);
    });
    return Object.keys(groups).sort(function (a, b) {
      return groups[b].length - groups[a].length || a.localeCompare(b);
    }).map(function (name) {
      return { name: name, posts: groups[name] };
    });
  }

  function buildAnimeControls() {
    var groups = groupPosts(currentPosts);
    ui.animeNav.innerHTML = "";
    ui.animeFilter.innerHTML = '<option value="">All on page</option>';

    groups.forEach(function (group) {
      var button = document.createElement("button");
      button.type = "button";
      button.dataset.anime = group.name;
      button.innerHTML = escapeHtml(group.name) +
        ' <span class="count">' + group.posts.length + "</span>";
      button.addEventListener("click", function () {
        selectedAnime = group.name;
        ui.animeFilter.value = group.name;
        render();
      });
      ui.animeNav.appendChild(button);

      var option = document.createElement("option");
      option.value = group.name;
      option.textContent = group.name + " (" + group.posts.length + ")";
      ui.animeFilter.appendChild(option);
    });

    if (selectedAnime && !groups.some(function (group) {
      return group.name === selectedAnime;
    })) {
      selectedAnime = "";
    }
    ui.animeFilter.value = selectedAnime;
  }

  function filteredPosts() {
    // Local filter is ONLY for narrowing the current page — whole-site search is live.
    var terms = ui.search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    // When live site search is active with a query, don't double-filter by raw text
    // (tag underscores vs spaces). Only anime sidebar filter applies.
    var localOnly = !liveState.active || !liveState.query;
    return currentPosts.filter(function (post) {
      if (selectedAnime && post.anime !== selectedAnime) {
        return false;
      }
      if (!localOnly || !terms.length) {
        return true;
      }
      var haystack = [
        post.id,
        post.anime,
        post.animeTag,
        post.uploader,
        post.source,
        (post.artists || []).join(" "),
        (post.tags || []).join(" ")
      ].join(" ").toLowerCase();
      return terms.every(function (term) {
        return haystack.indexOf(term) !== -1;
      });
    });
  }

  function render() {
    var posts = filteredPosts();
    var groups = groupPosts(posts);
    ui.sections.innerHTML = "";
    ui.empty.hidden = posts.length !== 0;
    ui.count.textContent = posts.length + (posts.length === 1 ? " POST" : " POSTS");

    Array.prototype.forEach.call(ui.animeNav.children, function (button) {
      button.classList.toggle("active", button.dataset.anime === selectedAnime);
    });

    groups.forEach(function (group) {
      var section = document.createElement("section");
      section.className = "anime-section";
      section.id = "anime-" + slugify(group.name);

      var heading = document.createElement("h2");
      heading.className = "section-title";
      heading.innerHTML = escapeHtml(group.name) +
        " <small>" + group.posts.length + " CUT" +
        (group.posts.length === 1 ? "" : "S") + "</small>";
      section.appendChild(heading);

      var grid = document.createElement("div");
      grid.className = "post-grid";
      group.posts.forEach(function (post) {
        grid.appendChild(createPostCard(post));
      });
      section.appendChild(grid);
      ui.sections.appendChild(section);
    });
    updatePagination();
  }

  function updatePagination() {
    ui.pagination.hidden = !liveState.active;
    if (!liveState.active) {
      return;
    }
    ui.previousPage.disabled = liveState.loading || liveState.page <= 1;
    ui.nextPage.disabled = liveState.loading || !liveState.nextPage;
    ui.nextPage.textContent = liveState.loading ?
      "LOADING…" : (liveState.nextPage ? "NEXT 40 →" : "END OF RESULTS");
    ui.pageNumber.disabled = liveState.loading;
    ui.goPage.disabled = liveState.loading;
    ui.pageNumber.value = liveState.page || 1;
    ui.pageStatus.textContent =
      "PAGE " + liveState.page + " · " + currentPosts.length + " POSTS · " +
      (liveState.source || "json").toUpperCase();
  }

  function createPostCard(post) {
    var card = ui.template.content.firstElementChild.cloneNode(true);
    var shell = card.querySelector(".media-shell");
    var poster = card.querySelector(".poster");
    var video = card.querySelector(".hover-video");
    var importButton = card.querySelector(".import-button");
    var openButton = card.querySelector(".open-button");

    if (post.status === "pending") {
      card.classList.add("pending");
    }
    poster.setAttribute("data-post-id", post.id);
    poster.src = post.localPreview || post.previewUrl;
    poster.alt = (post.anime || "Sakuga") + " post " + post.id;
    poster.onerror = function () {
      if (post.localPreview && poster.getAttribute("src") !== post.localPreview) {
        poster.src = post.localPreview;
        return;
      }
      poster.removeAttribute("src");
      poster.alt = "Preview unavailable";
    };

    card.querySelector(".post-id").textContent = "#" + post.id;
    card.querySelector(".dimensions").textContent =
      post.width + "×" + post.height +
      (post.score ? " · ★" + post.score : "") +
      (post.fileSize ? " · " + formatBytes(post.fileSize) : "");
    card.querySelector(".tag-line").textContent =
      (post.artists && post.artists.length ? post.artists.join(", ") + " · " : "") +
      post.tags.filter(function (tag) {
        return tag !== post.animeTag && tag !== "animated";
      }).slice(0, 5).join(" ");
    card.title = post.tags.join(" ");

    shell.addEventListener("mouseenter", function () {
      schedulePreview(shell, video, post);
    });
    shell.addEventListener("mouseleave", function () {
      stopPreview(shell, video);
    });
    importButton.addEventListener("click", function (event) {
      event.stopPropagation();
      importPost(post, importButton);
    });
    openButton.addEventListener("click", function (event) {
      event.stopPropagation();
      openExternal(post.postUrl);
    });
    return card;
  }

  function schedulePreview(shell, video, post) {
    stopTimer(shell);
    var timer = window.setTimeout(function () {
      var source = post.localMedia || post.fileUrl;
      if (!source) {
        return;
      }
      video.src = source;
      shell.classList.add("previewing");
      video.play().catch(function () {
        shell.classList.remove("previewing");
      });
    }, 220);
    hoverTimers.set(shell, timer);
  }

  function stopTimer(shell) {
    var timer = hoverTimers.get(shell);
    if (timer) {
      window.clearTimeout(timer);
      hoverTimers.delete(shell);
    }
  }

  function stopPreview(shell, video) {
    stopTimer(shell);
    window.setTimeout(function () {
      if (shell.matches(":hover")) {
        return;
      }
      video.pause();
      video.removeAttribute("src");
      video.load();
      shell.classList.remove("previewing");
    }, 100);
  }

  function importPost(post, button) {
    if (!node.fs || !node.path) {
      setNotice("The panel is in browser preview mode. Open it inside After Effects to import.", "error");
      return;
    }
    if (post.fileExt === "webm") {
      setNotice(
        "Post #" + post.id + " is a WebM file, which After Effects cannot import. " +
        "Use ↗ to open the post and look for an MP4 version.",
        "error"
      );
      return;
    }
    button.disabled = true;
    button.textContent = "PREPARING…";
    setNotice("Preparing post #" + post.id + " for After Effects…");

    resolveMedia(post, function (received, total) {
      button.textContent = total ?
        "↓ " + Math.min(99, Math.round(received / total * 100)) + "%" :
        "↓ " + formatBytes(received);
    }).then(function (filePath) {
      button.textContent = "ADDING…";
      return importIntoAfterEffects(post, filePath);
    }).then(function (result) {
      if (!result.ok) {
        throw new Error(result.message || "After Effects could not import the clip.");
      }
      button.textContent = result.inComp === false ? "✓ IN PROJECT" : "✓ ADDED";
      setNotice(result.message, "success");
      rememberImport(post, result.filePath);
    }).catch(function (error) {
      button.disabled = false;
      button.textContent = "+ TIMELINE";
      setNotice(error.message || String(error), "error");
    });
  }

  function resolveMedia(post, onProgress) {
    if (post.localMedia) {
      var bundled = node.path.join(extensionRoot, post.localMedia.replace(/\//g, node.path.sep));
      if (node.fs.existsSync(bundled) && validateMagic(bundled, post.fileExt)) {
        return Promise.resolve(bundled);
      }
    }
    return downloadPost(post, onProgress);
  }

  function downloadPost(post, onProgress) {
    assertAllowedMediaUrl(post.fileUrl);
    node.fs.mkdirSync(cacheDir, { recursive: true });
    var extension = allowedExtension(post.fileExt);
    var safeHash = /^[a-f0-9]{32}$/i.test(post.md5) ? post.md5 : String(post.id);
    var destination = node.path.join(
      cacheDir,
      "sakuga_" + post.id + "_" + safeHash + "." + extension
    );
    if (node.fs.existsSync(destination) && validateMagic(destination, extension)) {
      return Promise.resolve(destination);
    }

    // Two clicks on the same post share one download instead of fighting over the .part file.
    if (inflightDownloads[destination]) {
      return inflightDownloads[destination];
    }
    var job = downloadUrl(post.fileUrl, destination, 0, onProgress).then(function (filePath) {
      if (!validateMagic(filePath, extension)) {
        try {
          node.fs.unlinkSync(filePath);
        } catch (_deleteError) {}
        throw new Error("The downloaded file did not match its advertised media format.");
      }
      return filePath;
    });
    inflightDownloads[destination] = job;
    var release = function () {
      delete inflightDownloads[destination];
    };
    job.then(release, release);
    return job;
  }

  function downloadUrl(rawUrl, destination, redirects, onProgress) {
    return new Promise(function (resolve, reject) {
      if (redirects > 3) {
        reject(new Error("Too many download redirects."));
        return;
      }
      assertAllowedMediaUrl(rawUrl);
      var request = node.https.get(rawUrl, {
        headers: {
          "User-Agent": USER_AGENT,
          "Accept": "video/mp4,video/webm,image/gif,image/jpeg,image/png,*/*;q=0.1"
        }
      }, function (response) {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          response.resume();
          var redirected = new node.url.URL(response.headers.location, rawUrl).toString();
          downloadUrl(redirected, destination, redirects + 1, onProgress).then(resolve, reject);
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error("Sakugabooru returned HTTP " + response.statusCode + "."));
          return;
        }

        var maximum = 500 * 1024 * 1024;
        var declared = Number(response.headers["content-length"] || 0);
        if (declared > maximum) {
          response.resume();
          reject(new Error("This media file exceeds the 500 MB safety limit."));
          return;
        }

        var temp = destination + ".part";
        var stream = node.fs.createWriteStream(temp);
        var received = 0;
        response.on("data", function (chunk) {
          received += chunk.length;
          if (received > maximum) {
            response.destroy(new Error("Download exceeded the 500 MB safety limit."));
            return;
          }
          if (onProgress) {
            onProgress(received, declared);
          }
        });
        response.pipe(stream);
        stream.on("finish", function () {
          stream.close(function () {
            try {
              if (node.fs.existsSync(destination)) {
                node.fs.unlinkSync(destination);
              }
              node.fs.renameSync(temp, destination);
              resolve(destination);
            } catch (error) {
              reject(error);
            }
          });
        });
        response.on("error", function (error) {
          stream.destroy();
          try {
            node.fs.unlinkSync(temp);
          } catch (_deleteError) {}
          reject(error);
        });
        stream.on("error", function (error) {
          response.destroy();
          try {
            node.fs.unlinkSync(temp);
          } catch (_deleteError) {}
          reject(error);
        });
      });
      request.setTimeout(30000, function () {
        request.destroy(new Error("The download timed out."));
      });
      request.on("error", reject);
    });
  }

  function assertAllowedMediaUrl(rawUrl) {
    var parsed = new node.url.URL(rawUrl);
    var host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" ||
        (host !== "sakugabooru.com" && !host.endsWith(".sakugabooru.com"))) {
      throw new Error("Blocked a media URL outside Sakugabooru.");
    }
  }

  function allowedExtension(extension) {
    var value = String(extension || "").toLowerCase();
    if (["mp4", "webm", "gif", "jpg", "jpeg", "png"].indexOf(value) === -1) {
      throw new Error("Unsupported media extension: " + value);
    }
    return value;
  }

  function validateMagic(filePath, extension) {
    try {
      var descriptor = node.fs.openSync(filePath, "r");
      var buffer = Buffer.alloc(16);
      var bytes = node.fs.readSync(descriptor, buffer, 0, 16, 0);
      node.fs.closeSync(descriptor);
      if (bytes < 4) {
        return false;
      }
      var hex = buffer.slice(0, bytes).toString("hex");
      if (extension === "mp4") {
        return buffer.slice(4, 8).toString("ascii") === "ftyp";
      }
      if (extension === "webm") {
        return hex.indexOf("1a45dfa3") === 0;
      }
      if (extension === "gif") {
        return buffer.slice(0, 3).toString("ascii") === "GIF";
      }
      if (extension === "png") {
        return hex.indexOf("89504e470d0a1a0a") === 0;
      }
      if (extension === "jpg" || extension === "jpeg") {
        return hex.indexOf("ffd8ff") === 0;
      }
      return false;
    } catch (_error) {
      return false;
    }
  }

  function importIntoAfterEffects(post, filePath) {
    var attribution = [
      "Sakugabooru #" + post.id,
      "Post: " + post.postUrl,
      "Anime tag: " + post.animeTag,
      post.artists && post.artists.length ? "Animator tag(s): " + post.artists.join(", ") : "",
      post.source ? "Source: " + post.source : "",
      "Tags: " + post.tags.join(" "),
      "Imported by SakugaBridge. Verify rights for your intended use."
    ].filter(Boolean).join("\n");
    var layerName = post.anime + " — #" + post.id;

    return evalAe(
      "SakugaBridge.importClip(" +
      jsxString(filePath) + "," +
      jsxString(layerName) + "," +
      jsxString(attribution) + "," +
      (ui.placePlayhead.checked ? "true" : "false") +
      ")"
    );
  }

  function jsxString(value) {
    return JSON.stringify(String(value == null ? "" : value))
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
  }

  function evalAe(script) {
    return new Promise(function (resolve) {
      if (!window.__adobe_cep__ || typeof window.__adobe_cep__.evalScript !== "function") {
        resolve({ ok: false, message: "After Effects is not connected." });
        return;
      }
      window.__adobe_cep__.evalScript(script, function (raw) {
        try {
          resolve(JSON.parse(raw));
        } catch (_error) {
          resolve({ ok: false, message: raw || "No response from After Effects." });
        }
      });
    });
  }

  function rememberImport(post, filePath) {
    importedPosts = importedPosts.filter(function (entry) {
      return entry.id !== post.id;
    });
    importedPosts.unshift({
      id: post.id,
      anime: post.anime,
      postUrl: post.postUrl,
      filePath: filePath
    });
    importedPosts = importedPosts.slice(0, 60);
    try {
      window.localStorage.setItem(IMPORT_LOG_KEY, JSON.stringify(importedPosts));
    } catch (_storageError) {}
    renderImported();
  }

  function loadImportLog() {
    try {
      var saved = JSON.parse(window.localStorage.getItem(IMPORT_LOG_KEY) || "[]");
      if (Array.isArray(saved)) {
        importedPosts = saved.filter(function (entry) {
          return entry && entry.id && entry.filePath;
        }).slice(0, 60);
      }
    } catch (_storageError) {}
  }

  function renderImported() {
    ui.importedList.innerHTML = "";
    if (!importedPosts.length) {
      ui.importedList.innerHTML =
        '<div class="empty-state"><div class="empty-mark">作</div>' +
        "<h2>No imports yet</h2><p>Add a cut and it will appear here.</p></div>";
      return;
    }
    importedPosts.forEach(function (entry) {
      var row = document.createElement("div");
      row.className = "imported-item";
      row.innerHTML = "<span>" + escapeHtml(entry.anime) +
        " · #" + escapeHtml(entry.id) + "</span><span>" +
        escapeHtml(entry.filePath) + "</span>";
      ui.importedList.appendChild(row);
    });
  }

  /* ---------- Live catalog (JSON API primary, HTML fallback) ---------- */

  function combineTags(parts) {
    return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }

  function activeTagQuery() {
    var sort = ui.sortSelect ? ui.sortSelect.value : "";
    var modeExtra = "";
    if (liveState.mode === "popular" && !sort) {
      modeExtra = "order:score";
    }
    return combineTags([liveState.query, sort || modeExtra]);
  }

  function buildJsonUrl(page, tags) {
    var parts = [
      "limit=" + PAGE_SIZE,
      "page=" + encodeURIComponent(page)
    ];
    if (tags) {
      parts.push("tags=" + encodeURIComponent(tags));
    }
    return "https://www.sakugabooru.com/post.json?" + parts.join("&");
  }

  function buildHtmlUrl(page, tags) {
    var parts = ["page=" + encodeURIComponent(page)];
    if (tags) {
      parts.push("tags=" + encodeURIComponent(tags));
    }
    return "https://www.sakugabooru.com/post?" + parts.join("&");
  }

  function fetchSiteSearch() {
    var raw = ui.search.value.trim();
    var query = SakugaParser.normalizeTagQuery(raw);
    // If user typed order:score in the box, peel it so Sort stays clean.
    liveState.mode = query ? "search" : (liveState.mode === "popular" ? "popular" : "latest");
    startLiveBrowse(query);
  }

  function startLiveBrowse(query) {
    if (!node.https) {
      setNotice("Live site search is available inside the After Effects panel.", "error");
      return;
    }
    liveState.active = true;
    liveState.query = String(query || "").trim();
    liveState.page = 0;
    liveState.nextPage = 1;
    selectedAnime = "";
    hideSuggest();
    updateHeading();
    loadSitePage(1);
  }

  function updateHeading() {
    var tags = activeTagQuery();
    if (liveState.mode === "popular" && !liveState.query) {
      ui.eyebrow.textContent = "POPULAR";
      ui.heading.textContent = "Highest scored";
    } else if (liveState.query) {
      ui.eyebrow.textContent = "SITE SEARCH";
      ui.heading.textContent = liveState.query;
    } else {
      ui.eyebrow.textContent = "LIVE CATALOG";
      ui.heading.textContent = tags ? "Latest · " + tags : "Latest Sakuga";
    }
  }

  function loadNextPage() {
    if (!liveState.active || !liveState.nextPage || liveState.loading) {
      return;
    }
    loadSitePage(liveState.nextPage);
  }

  function loadPreviousPage() {
    if (!liveState.active || liveState.page <= 1 || liveState.loading) {
      return;
    }
    loadSitePage(liveState.page - 1);
  }

  function goToPage() {
    var page = Math.max(1, parseInt(ui.pageNumber.value, 10) || 1);
    if (!liveState.active || liveState.loading) {
      return;
    }
    loadSitePage(page);
  }

  function loadSitePage(page) {
    var requestId = liveState.requestId += 1;
    liveState.loading = true;
    ui.fetchSearch.textContent = "LOADING…";
    updatePagination();
    updateHeading();
    var tags = activeTagQuery();
    setNotice(
      "Loading Sakugabooru page " + page +
      (tags ? " · " + tags : "") + "…"
    );

    fetchPostsPage(page, tags).then(function (payload) {
      if (requestId !== liveState.requestId) {
        return null;
      }
      var incoming = payload.posts.map(attachOfflineAssets);
      incoming.forEach(useCachedPreview);
      return Promise.resolve().then(function () {
        currentPosts = incoming;
        liveState.page = page;
        liveState.nextPage = payload.nextPage;
        liveState.source = payload.source;
        buildAnimeControls();
        render();
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
        if (!incoming.length) {
          setNotice(
            "No posts for “" + (tags || "(empty)") +
            "”. Check Tags tab for the exact spelling (underscores).",
            "error"
          );
          suggestAlternatives(liveState.query || tags);
        } else {
          setNotice(
            "Page " + page + " · " + currentPosts.length +
            " posts via " + payload.source.toUpperCase() +
            ". Hover to preview · + TIMELINE to import.",
            "success"
          );
          if (ui.emptySuggestions) {
            ui.emptySuggestions.innerHTML = "";
          }
        }
        cachePostPreviews(incoming);
      });
    }).catch(function (error) {
      if (requestId !== liveState.requestId) {
        return;
      }
      if (liveState.page === 0) {
        showOfflineFallback(
          "Live Sakugabooru could not be reached, so the saved fallback is showing. " +
          (error.message || String(error))
        );
      } else {
        setNotice(error.message || String(error), "error");
      }
    }).finally(function () {
      if (requestId !== liveState.requestId) {
        return;
      }
      liveState.loading = false;
      ui.fetchSearch.disabled = false;
      ui.fetchSearch.textContent = "SEARCH SITE";
      updatePagination();
    });
  }

  function fetchPostsPage(page, tags) {
    var jsonUrl = buildJsonUrl(page, tags);
    return fetchJson(jsonUrl).then(function (records) {
      if (!Array.isArray(records)) {
        throw new Error("Unexpected JSON response from Sakugabooru.");
      }
      var posts = SakugaParser.normalizeJsonPosts(records, tagTypeCache);
      // Moebooru: full page ⇒ likely more; short page ⇒ end.
      var nextPage = records.length >= PAGE_SIZE ? page + 1 : null;
      return { posts: posts, nextPage: nextPage, source: "json" };
    }).catch(function (jsonError) {
      // Fallback: scrape HTML page the old way.
      var htmlUrl = buildHtmlUrl(page, tags);
      return fetchText(htmlUrl).then(function (html) {
        var parsed = SakugaParser.parseIndex(html);
        tagTypeCache = SakugaParser.mergeTagTypes(tagTypeCache, parsed.tagTypes || {});
        return {
          posts: parsed.posts,
          nextPage: parsed.nextPage,
          source: "html"
        };
      }).catch(function () {
        throw jsonError;
      });
    });
  }

  function fetchJson(rawUrl) {
    return fetchText(rawUrl).then(function (text) {
      return JSON.parse(text);
    });
  }

  function fetchText(rawUrl, redirects) {
    redirects = redirects || 0;
    return new Promise(function (resolve, reject) {
      if (!node.https) {
        reject(new Error("HTTPS is unavailable in this host."));
        return;
      }
      if (redirects > 3) {
        reject(new Error("Too many redirects."));
        return;
      }
      var parsed = new node.url.URL(rawUrl);
      if (parsed.protocol !== "https:" || parsed.hostname !== "www.sakugabooru.com") {
        reject(new Error("Blocked a request outside Sakugabooru."));
        return;
      }
      var request = node.https.get(rawUrl, {
        headers: {
          "User-Agent": USER_AGENT,
          "Accept": "application/json,text/html,*/*;q=0.1"
        }
      }, function (response) {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          response.resume();
          var redirected = new node.url.URL(response.headers.location, rawUrl).toString();
          fetchText(redirected, redirects + 1).then(resolve, reject);
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error("Sakugabooru returned HTTP " + response.statusCode + "."));
          return;
        }
        var chunks = [];
        var size = 0;
        response.on("data", function (chunk) {
          size += chunk.length;
          if (size > 12 * 1024 * 1024) {
            response.destroy(new Error("Response exceeded the 12 MB safety limit."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", function () {
          resolve(Buffer.concat(chunks).toString("utf8"));
        });
        response.on("error", reject);
      });
      request.setTimeout(25000, function () {
        request.destroy(new Error("Sakugabooru request timed out."));
      });
      request.on("error", reject);
    });
  }

  function attachOfflineAssets(post) {
    var saved = seedById[post.id];
    if (saved) {
      post.localPreview = saved.localPreview || "";
      post.localMedia = saved.localMedia || "";
    }
    return post;
  }

  function cachePostPreviews(posts) {
    if (!node.fs || !node.path || !previewCacheDir) {
      return Promise.resolve(posts);
    }
    node.fs.mkdirSync(previewCacheDir, { recursive: true });
    var queue = posts.slice();
    var workers = [];

    function worker() {
      var post = queue.shift();
      if (!post) {
        return Promise.resolve();
      }
      return cacheOnePreview(post).catch(function () {
        // The remote URL remains as a last-resort fallback.
      }).then(worker);
    }

    for (var index = 0; index < Math.min(6, posts.length); index += 1) {
      workers.push(worker());
    }
    return Promise.all(workers).then(function () {
      return posts;
    });
  }

  function previewCachePath(post) {
    var safeName = /^[a-f0-9]{32}$/i.test(post.md5) ?
      post.md5 + ".jpg" : "post_" + post.id + ".jpg";
    return node.path.join(previewCacheDir, safeName);
  }

  // Synchronous: point the card at a thumbnail we already have on disk.
  function useCachedPreview(post) {
    if (post.localPreview || !node.fs || !node.path || !previewCacheDir) {
      return post;
    }
    try {
      var cached = previewCachePath(post);
      if (node.fs.existsSync(cached) && validateMagic(cached, "jpg")) {
        post.localPreview = filePathToUrl(cached);
      }
    } catch (_cacheError) {}
    return post;
  }

  // A card whose remote thumbnail never arrived picks up the cached copy.
  function patchPoster(post) {
    var images = ui.sections.querySelectorAll('img.poster[data-post-id="' + post.id + '"]');
    Array.prototype.forEach.call(images, function (image) {
      if (!image.getAttribute("src") || (image.complete && image.naturalWidth === 0)) {
        image.alt = (post.anime || "Sakuga") + " post " + post.id;
        image.src = post.localPreview;
      }
    });
  }

  function cacheOnePreview(post) {
    if (post.localPreview || !post.previewUrl) {
      return Promise.resolve(post);
    }
    var destination = previewCachePath(post);
    if (node.fs.existsSync(destination) && validateMagic(destination, "jpg")) {
      post.localPreview = filePathToUrl(destination);
      patchPoster(post);
      return Promise.resolve(post);
    }
    assertAllowedMediaUrl(post.previewUrl);
    return downloadUrl(post.previewUrl, destination, 0).then(function () {
      if (!validateMagic(destination, "jpg")) {
        try {
          node.fs.unlinkSync(destination);
        } catch (_deleteError) {}
        throw new Error("Invalid preview image for post #" + post.id);
      }
      post.localPreview = filePathToUrl(destination);
      patchPoster(post);
      return post;
    });
  }

  function filePathToUrl(filePath) {
    return encodeURI("file:///" + filePath.replace(/\\/g, "/")).replace(/#/g, "%23");
  }

  function showOfflineFallback(reason) {
    liveState.active = false;
    liveState.query = "";
    liveState.page = 0;
    liveState.nextPage = 1;
    liveState.mode = "latest";
    currentPosts = seedPosts.slice();
    selectedAnime = "";
    ui.heading.textContent = "Offline Saved Sakuga";
    ui.eyebrow.textContent = "OFFLINE";
    buildAnimeControls();
    render();
    setNotice(
      reason || seedPosts.length +
      " saved fallback posts ready. Use SEARCH SITE to reconnect.",
      reason ? "error" : ""
    );
  }

  /* ---------- Tag autocomplete + empty-state suggestions ---------- */

  function hideSuggest() {
    suggestSeq += 1;
    if (ui.suggestBox) {
      ui.suggestBox.hidden = true;
      ui.suggestBox.innerHTML = "";
    }
  }

  function showSuggest(rows) {
    if (!ui.suggestBox) {
      return;
    }
    ui.suggestBox.innerHTML = "";
    if (!rows || !rows.length) {
      hideSuggest();
      return;
    }
    if (document.activeElement !== ui.search) {
      hideSuggest();
      return;
    }
    rows.slice(0, 12).forEach(function (row) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "suggest-item";
      var typeLabel = SakugaParser.tagTypeFromCode(row.type);
      btn.innerHTML =
        '<span class="suggest-name">' + escapeHtml(row.name) + "</span>" +
        '<span class="suggest-meta">' + escapeHtml(typeLabel) +
        " · " + Number(row.count || 0) + "</span>";
      btn.addEventListener("mousedown", function (event) {
        event.preventDefault();
        ui.search.value = row.name;
        hideSuggest();
        liveState.mode = "search";
        startLiveBrowse(row.name);
      });
      ui.suggestBox.appendChild(btn);
    });
    ui.suggestBox.hidden = false;
  }

  function scheduleSuggest() {
    if (suggestTimer) {
      window.clearTimeout(suggestTimer);
    }
    var raw = ui.search.value.trim();
    if (!node.https || raw.length < 2) {
      hideSuggest();
      return;
    }
    suggestTimer = window.setTimeout(function () {
      loadTagSuggestions(raw);
    }, 220);
  }

  function loadTagSuggestions(raw) {
    var name = raw.replace(/\s+/g, "_");
    var seq = suggestSeq += 1;
    // name* prefix search (Moebooru).
    var url = "https://www.sakugabooru.com/tag.json?limit=12&order=count&name=" +
      encodeURIComponent(name + "*");
    fetchJson(url).then(function (rows) {
      if (!Array.isArray(rows) || !rows.length) {
        // Also try contains-style by bare name.
        return fetchJson(
          "https://www.sakugabooru.com/tag.json?limit=12&order=count&name=" +
          encodeURIComponent("*" + name + "*")
        );
      }
      return rows;
    }).then(function (rows) {
      if (seq !== suggestSeq) {
        return;
      }
      if (!Array.isArray(rows)) {
        hideSuggest();
        return;
      }
      tagTypeCache = SakugaParser.mergeTagTypes(
        tagTypeCache,
        SakugaParser.tagTypesFromTagRecords(rows)
      );
      showSuggest(rows);
    }).catch(function () {
      if (seq === suggestSeq) {
        hideSuggest();
      }
    });
  }

  function suggestAlternatives(query) {
    if (!ui.emptySuggestions || !node.https || !query) {
      return;
    }
    var name = String(query).split(/\s+/)[0].replace(/^order:.*/, "");
    if (!name || name.length < 2) {
      return;
    }
    var url = "https://www.sakugabooru.com/tag.json?limit=8&order=count&name=" +
      encodeURIComponent("*" + name.replace(/\s+/g, "_") + "*");
    fetchJson(url).then(function (rows) {
      ui.emptySuggestions.innerHTML = "";
      if (!Array.isArray(rows) || !rows.length) {
        return;
      }
      var title = document.createElement("div");
      title.className = "suggest-title";
      title.textContent = "Did you mean:";
      ui.emptySuggestions.appendChild(title);
      rows.forEach(function (row) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip";
        btn.textContent = row.name + " (" + row.count + ")";
        btn.addEventListener("click", function () {
          ui.search.value = row.name;
          liveState.mode = "search";
          switchView("library");
          startLiveBrowse(row.name);
        });
        ui.emptySuggestions.appendChild(btn);
      });
    }).catch(function () {});
  }

  /* ---------- Tags / Artists / Pools tabs ---------- */

  function loadPopularCopyrights() {
    return fetchJson(
      "https://www.sakugabooru.com/tag.json?limit=80&order=count&type=3"
    ).then(function (rows) {
      tagTypeCache = SakugaParser.mergeTagTypes(
        tagTypeCache,
        SakugaParser.tagTypesFromTagRecords(rows)
      );
      return rows;
    });
  }

  function renderBrowseList(container, rows, kind) {
    container.innerHTML = "";
    if (!rows || !rows.length) {
      container.innerHTML =
        '<div class="empty-state"><div class="empty-mark">作</div>' +
        "<h2>Nothing found</h2><p>Try another filter.</p></div>";
      return;
    }
    rows.forEach(function (row) {
      var item = document.createElement("button");
      item.type = "button";
      item.className = "browse-item";
      if (kind === "pool") {
        item.innerHTML =
          '<span class="browse-name">' + escapeHtml(String(row.name || "").replace(/_/g, " ")) +
          '</span><span class="browse-meta">' +
          Number(row.post_count || 0) + " posts</span>";
        item.addEventListener("click", function () {
          var tag = row.id ? "pool:" + row.id :
            "pool:" + String(row.name || "").replace(/\s+/g, "_");
          ui.search.value = tag;
          liveState.mode = "search";
          switchView("library");
          startLiveBrowse(tag);
        });
      } else {
        var count = Number(row.count || 0);
        var typeLabel = kind === "artist" ? "artist" : SakugaParser.tagTypeFromCode(row.type);
        item.innerHTML =
          '<span class="browse-name">' + escapeHtml(row.name) +
          '</span><span class="browse-meta">' + escapeHtml(typeLabel) +
          " · " + count + "</span>";
        item.addEventListener("click", function () {
          ui.search.value = row.name;
          liveState.mode = "search";
          switchView("library");
          startLiveBrowse(row.name);
        });
      }
      container.appendChild(item);
    });
  }

  function loadTagsBrowse() {
    if (!node.https) {
      ui.tagsList.innerHTML = "<p class='fine-print'>Available inside After Effects.</p>";
      return;
    }
    ui.tagsList.innerHTML = "<p class='fine-print'>Loading tags…</p>";
    var type = ui.tagTypeFilter.value;
    var filter = ui.tagFilter.value.trim().replace(/\s+/g, "_");
    var parts = ["limit=100", "order=count"];
    if (type !== "") {
      parts.push("type=" + encodeURIComponent(type));
    }
    if (filter) {
      parts.push("name=" + encodeURIComponent("*" + filter + "*"));
    }
    fetchJson("https://www.sakugabooru.com/tag.json?" + parts.join("&")).then(function (rows) {
      tagTypeCache = SakugaParser.mergeTagTypes(
        tagTypeCache,
        SakugaParser.tagTypesFromTagRecords(rows)
      );
      renderBrowseList(ui.tagsList, rows, "tag");
      setNotice("Loaded " + (rows && rows.length || 0) + " tags. Click one to search posts.", "success");
    }).catch(function (error) {
      ui.tagsList.innerHTML = "<p class='fine-print error-text'>" +
        escapeHtml(error.message || String(error)) + "</p>";
      setNotice(error.message || String(error), "error");
    });
  }

  function loadArtistsBrowse() {
    if (!node.https) {
      ui.artistsList.innerHTML = "<p class='fine-print'>Available inside After Effects.</p>";
      return;
    }
    ui.artistsList.innerHTML = "<p class='fine-print'>Loading artists…</p>";
    var filter = ui.artistFilter.value.trim().replace(/\s+/g, "_");
    var parts = ["limit=100", "order=count", "type=1"];
    if (filter) {
      parts.push("name=" + encodeURIComponent("*" + filter + "*"));
    }
    // Prefer tag.json type=1 (artist) so counts are real post counts.
    fetchJson("https://www.sakugabooru.com/tag.json?" + parts.join("&")).then(function (rows) {
      // Drop the huge artist_unknown bucket from the top of the list for clarity.
      rows = (rows || []).filter(function (row) {
        return row.name !== "artist_unknown";
      });
      tagTypeCache = SakugaParser.mergeTagTypes(
        tagTypeCache,
        SakugaParser.tagTypesFromTagRecords(rows)
      );
      renderBrowseList(ui.artistsList, rows, "artist");
      setNotice("Loaded " + rows.length + " artists. Click one to search their cuts.", "success");
    }).catch(function (error) {
      ui.artistsList.innerHTML = "<p class='fine-print error-text'>" +
        escapeHtml(error.message || String(error)) + "</p>";
      setNotice(error.message || String(error), "error");
    });
  }

  function loadPoolsBrowse() {
    if (!node.https) {
      ui.poolsList.innerHTML = "<p class='fine-print'>Available inside After Effects.</p>";
      return;
    }
    ui.poolsList.innerHTML = "<p class='fine-print'>Loading pools…</p>";
    var filter = ui.poolFilter.value.trim();
    // pool.json pages at 20 and ignores limit, so the name filter has to run on the server.
    fetchJson("https://www.sakugabooru.com/pool.json" +
      (filter ? "?query=" + encodeURIComponent(filter) : "")).then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      // Sort by post count desc for usefulness.
      rows.sort(function (a, b) {
        return Number(b.post_count || 0) - Number(a.post_count || 0);
      });
      renderBrowseList(ui.poolsList, rows, "pool");
      setNotice("Loaded " + rows.length + " pools. Click one to open its posts.", "success");
    }).catch(function (error) {
      ui.poolsList.innerHTML = "<p class='fine-print error-text'>" +
        escapeHtml(error.message || String(error)) + "</p>";
      setNotice(error.message || String(error), "error");
    });
  }

  function buildQuickTags() {
    if (!ui.quickTags) {
      return;
    }
    ui.quickTags.innerHTML = "";
    QUICK_STARTERS.forEach(function (item) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.textContent = item.label;
      chip.addEventListener("click", function () {
        if (item.query === "order:score") {
          ui.sortSelect.value = "order:score";
          ui.search.value = "";
          liveState.mode = "popular";
          switchView("library");
          startLiveBrowse("");
          return;
        }
        ui.search.value = item.query;
        liveState.mode = item.query ? "search" : "latest";
        if (!item.query) {
          ui.sortSelect.value = "";
        }
        switchView("library");
        startLiveBrowse(item.query);
      });
      ui.quickTags.appendChild(chip);
    });
  }

  function openExternal(url) {
    if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) {
      window.cep.util.openURLInDefaultBrowser(url);
    } else if (window.__adobe_cep__ && window.__adobe_cep__.openURLInDefaultBrowser) {
      window.__adobe_cep__.openURLInDefaultBrowser(url);
    } else {
      window.open(url, "_blank", "noopener");
    }
  }

  function revealCache() {
    if (!cacheDir || !node.fs) {
      setNotice("The media cache is created when the panel runs inside After Effects.", "error");
      return;
    }
    node.fs.mkdirSync(cacheDir, { recursive: true });
    var fileUrl = "file:///" + cacheDir.replace(/\\/g, "/");
    openExternal(fileUrl);
    setNotice("Media cache: " + cacheDir);
  }

  function connectRuntime() {
    if (!window.__adobe_cep__ || typeof window.__adobe_cep__.evalScript !== "function") {
      ui.runtime.textContent = "Browser preview mode";
      return;
    }
    evalAe("SakugaBridge.ping()").then(function (result) {
      ui.runtime.textContent = result.ok ? result.message : "After Effects connection unavailable";
    });
  }

  function switchView(name) {
    document.querySelectorAll(".view").forEach(function (view) {
      view.classList.toggle("active", view.id === name + "-view");
    });
    document.querySelectorAll(".nav-link[data-view]").forEach(function (button) {
      var isActive = button.dataset.view === name;
      if (name === "library") {
        isActive = button.dataset.view === "library" &&
          (!button.dataset.mode || button.dataset.mode === liveState.mode ||
            (liveState.mode === "search" && button.dataset.mode === "latest"));
        if (button.dataset.mode === "popular") {
          isActive = liveState.mode === "popular";
        }
        if (button.dataset.mode === "latest") {
          isActive = liveState.mode === "latest" || liveState.mode === "search";
        }
      }
      button.classList.toggle("active", isActive);
    });
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function slugify(value) {
    return String(value || "other").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  }

  /* ---------- Events ---------- */

  ui.search.addEventListener("input", function () {
    // While typing, only refresh local filter if we're offline; otherwise suggest tags.
    if (!liveState.active) {
      render();
    }
    scheduleSuggest();
  });
  ui.search.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      fetchSiteSearch();
    } else if (event.key === "Escape") {
      ui.search.value = "";
      hideSuggest();
      if (!liveState.active) {
        render();
      }
    }
  });
  ui.search.addEventListener("blur", function () {
    window.setTimeout(hideSuggest, 150);
  });

  ui.animeFilter.addEventListener("change", function () {
    selectedAnime = ui.animeFilter.value;
    render();
  });
  ui.sortSelect.addEventListener("change", function () {
    if (liveState.active) {
      loadSitePage(1);
    }
  });
  ui.fetchSearch.addEventListener("click", fetchSiteSearch);
  ui.previousPage.addEventListener("click", loadPreviousPage);
  ui.nextPage.addEventListener("click", loadNextPage);
  ui.goPage.addEventListener("click", goToPage);
  ui.pageNumber.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      goToPage();
    }
  });
  ui.useOffline.addEventListener("click", function () {
    showOfflineFallback();
  });
  ui.openCache.addEventListener("click", revealCache);

  ui.tagReload.addEventListener("click", loadTagsBrowse);
  ui.tagFilter.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      loadTagsBrowse();
    }
  });
  ui.tagTypeFilter.addEventListener("change", loadTagsBrowse);
  ui.artistReload.addEventListener("click", loadArtistsBrowse);
  ui.artistFilter.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      loadArtistsBrowse();
    }
  });
  ui.poolReload.addEventListener("click", loadPoolsBrowse);
  ui.poolFilter.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      loadPoolsBrowse();
    }
  });

  document.querySelectorAll("[data-external]").forEach(function (link) {
    link.addEventListener("click", function (event) {
      event.preventDefault();
      openExternal(link.href);
    });
  });

  document.querySelectorAll(".nav-link[data-view]").forEach(function (button) {
    button.addEventListener("click", function () {
      var view = button.dataset.view;
      if (view === "library") {
        var mode = button.dataset.mode || "latest";
        liveState.mode = mode;
        if (mode === "popular") {
          ui.search.value = "";
          if (!ui.sortSelect.value) {
            ui.sortSelect.value = "order:score";
          }
          switchView("library");
          startLiveBrowse("");
        } else if (mode === "latest") {
          ui.search.value = "";
          ui.sortSelect.value = "";
          switchView("library");
          startLiveBrowse("");
        } else {
          switchView("library");
        }
        return;
      }
      if (view === "tags") {
        switchView("tags");
        loadTagsBrowse();
        return;
      }
      if (view === "artists") {
        switchView("artists");
        loadArtistsBrowse();
        return;
      }
      if (view === "pools") {
        switchView("pools");
        loadPoolsBrowse();
        return;
      }
      if (view === "favorites") {
        switchView("favorites");
      }
    });
  });

  var versionBadge = document.getElementById("version-badge");
  if (versionBadge) {
    versionBadge.textContent = "v" + VERSION;
  }
  loadImportLog();
  buildQuickTags();
  buildAnimeControls();
  render();
  renderImported();
  connectRuntime();

  if (node.https) {
    loadPopularCopyrights().catch(function () {
      return null;
    }).then(function () {
      liveState.mode = "latest";
      startLiveBrowse("");
    });
  } else {
    showOfflineFallback();
  }
})();
