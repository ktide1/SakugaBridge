(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SakugaParser = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var FALLBACK_STOP_TAGS = {
    animated: true,
    artist_unknown: true,
    beams: true,
    debris: true,
    effects: true,
    explosions: true,
    fighting: true,
    lightning: true,
    mecha: true,
    missiles: true,
    presumed: true,
    remake: true,
    smears: true,
    smoke: true,
    western: true,
    wind: true
  };

  function decodeHtml(value) {
    return String(value || "")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&#x27;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");
  }

  function decodeQuery(value) {
    try {
      return decodeURIComponent(String(value || "").replace(/\+/g, " "));
    } catch (_error) {
      return String(value || "");
    }
  }

  function extractTagTypes(html) {
    var result = {};
    var itemPattern = /<li[^>]*class=["'][^"']*tag-type-(artist|copyright|general|meta)[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
    var itemMatch;
    while ((itemMatch = itemPattern.exec(html))) {
      var type = itemMatch[1].toLowerCase();
      var body = itemMatch[2];
      var linkPattern = /href=["']\/post\?tags=([^"'&]+)[^"']*["']/gi;
      var linkMatch;
      while ((linkMatch = linkPattern.exec(body))) {
        var tag = decodeQuery(linkMatch[1]).trim();
        if (tag && tag.indexOf("order:") !== 0) {
          result[tag] = type;
        }
      }
    }
    return result;
  }

  function extractRegisteredPosts(html) {
    var posts = [];
    var token = "Post.register(";
    var cursor = 0;
    while ((cursor = html.indexOf(token, cursor)) !== -1) {
      var start = html.indexOf("{", cursor + token.length);
      if (start === -1) {
        break;
      }
      var end = findJsonObjectEnd(html, start);
      if (end === -1) {
        break;
      }
      var raw = html.slice(start, end);
      try {
        var post = JSON.parse(raw);
        if (post && post.id && post.file_url) {
          posts.push(post);
        }
      } catch (_error) {
        // A malformed record is ignored so one bad post cannot break the panel.
      }
      cursor = end;
    }
    return posts;
  }

  function findJsonObjectEnd(text, start) {
    var depth = 0;
    var inString = false;
    var escaped = false;
    for (var index = start; index < text.length; index += 1) {
      var character = text.charAt(index);
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (character === "\\") {
          escaped = true;
        } else if (character === '"') {
          inString = false;
        }
        continue;
      }
      if (character === '"') {
        inString = true;
      } else if (character === "{") {
        depth += 1;
      } else if (character === "}") {
        depth -= 1;
        if (depth === 0) {
          return index + 1;
        }
      }
    }
    return -1;
  }

  function titleize(tag) {
    return String(tag || "Other")
      .replace(/_/g, " ")
      .replace(/\s+/g, " ")
      .replace(/(^|[\s-])([a-z])/g, function (_whole, space, letter) {
        return space + letter.toUpperCase();
      });
  }

  function chooseAnime(tags, tagTypes) {
    var copyrights = tags.filter(function (tag) {
      return tagTypes[tag] === "copyright";
    });
    if (copyrights.length) {
      copyrights.sort(function (a, b) {
        var aSeries = /(?:series|season|_[0-9]+)$/.test(a) ? 1 : 0;
        var bSeries = /(?:series|season|_[0-9]+)$/.test(b) ? 1 : 0;
        return bSeries - aSeries || b.length - a.length;
      });
      return copyrights[0];
    }

    var candidates = tags.filter(function (tag) {
      return !FALLBACK_STOP_TAGS[tag] &&
        tagTypes[tag] !== "artist" &&
        tagTypes[tag] !== "general" &&
        tagTypes[tag] !== "meta";
    });
    if (candidates.length === 1) {
      return candidates[0];
    }
    if (candidates.length > 1) {
      candidates.sort(function (a, b) {
        return b.length - a.length;
      });
      if (/\d/.test(candidates[0]) ||
          candidates[0].length >= 12 ||
          candidates[0].length >= candidates[1].length + 3) {
        return candidates[0];
      }
    }
    return "other";
  }

  // Moebooru tag types used by Sakugabooru JSON API.
  var MOEBOORU_TYPE = {
    0: "general",
    1: "artist",
    3: "copyright",
    4: "character",
    5: "meta"
  };

  function tagTypeFromCode(code) {
    return MOEBOORU_TYPE[Number(code)] || "general";
  }

  function mergeTagTypes(base, extra) {
    var out = {};
    var key;
    if (base) {
      for (key in base) {
        if (Object.prototype.hasOwnProperty.call(base, key)) {
          out[key] = base[key];
        }
      }
    }
    if (extra) {
      for (key in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, key)) {
          out[key] = extra[key];
        }
      }
    }
    return out;
  }

  function tagTypesFromTagRecords(records) {
    var result = {};
    (records || []).forEach(function (row) {
      if (row && row.name) {
        result[row.name] = tagTypeFromCode(row.type);
      }
    });
    return result;
  }

  function normalizePost(post, tagTypes) {
    tagTypes = tagTypes || {};
    var tags = String(post.tags || "").split(/\s+/).filter(Boolean);
    var animeTag = chooseAnime(tags, tagTypes);
    var artistTags = tags.filter(function (tag) {
      return tagTypes[tag] === "artist" && tag !== "artist_unknown";
    });
    // When tag types are unknown (raw JSON without catalog), keep likely animator names.
    if (!artistTags.length) {
      artistTags = tags.filter(function (tag) {
        return !FALLBACK_STOP_TAGS[tag] &&
          tagTypes[tag] !== "copyright" &&
          tagTypes[tag] !== "general" &&
          tagTypes[tag] !== "meta" &&
          tagTypes[tag] !== "character" &&
          /_/.test(tag) === false &&
          tag.length >= 4 &&
          tag.length <= 28 &&
          !/\d{2,}/.test(tag);
      }).slice(0, 3);
      // Prefer explicit artist_ type hits only — clear weak guesses if a series tag looks better.
      if (animeTag !== "other") {
        artistTags = artistTags.filter(function (tag) {
          return tag !== animeTag;
        });
      }
    }
    return {
      id: Number(post.id),
      tags: tags,
      animeTag: animeTag,
      anime: animeTag === "other" ? "Other / Unclassified" : titleize(animeTag),
      artists: artistTags,
      uploader: post.author || "",
      source: post.source || "",
      score: Number(post.score || 0),
      rating: post.rating || "",
      status: post.status || "active",
      md5: post.md5 || "",
      fileSize: Number(post.file_size || 0),
      fileExt: String(post.file_ext || "").toLowerCase(),
      fileUrl: post.file_url,
      previewUrl: post.preview_url || "",
      sampleUrl: post.sample_url || post.file_url || "",
      width: Number(post.width || post.sample_width || 0),
      height: Number(post.height || post.sample_height || 0),
      createdAt: Number(post.created_at || 0),
      postUrl: "https://www.sakugabooru.com/post/show/" + post.id
    };
  }

  function normalizeJsonPosts(records, tagTypes) {
    var seen = {};
    var posts = [];
    (records || []).forEach(function (post) {
      if (!post || !post.id || !post.file_url) {
        return;
      }
      if (seen[post.id]) {
        return;
      }
      seen[post.id] = true;
      posts.push(normalizePost(post, tagTypes || {}));
    });
    return posts;
  }

  /** Normalize free-text search into Sakugabooru tag query (spaces → underscores). */
  function normalizeTagQuery(raw) {
    var text = String(raw || "").trim();
    if (!text) {
      return "";
    }
    // Allow multiple tags separated by commas.
    if (text.indexOf(",") !== -1) {
      return text.split(",").map(function (part) {
        return part.trim().replace(/\s+/g, "_");
      }).filter(Boolean).join(" ");
    }
    // Bare post id → id:N
    if (/^\d{3,}$/.test(text)) {
      return "id:" + text;
    }
    // Already looks like a tag query (underscores / operators).
    if (/[_:]/.test(text) || /\sorder:/.test(text)) {
      return text.replace(/\s+/g, " ").trim();
    }
    // Multi-word without commas: treat as one tag with underscores.
    return text.replace(/\s+/g, "_");
  }

  function extractNextPage(html) {
    var anchorPattern = /<a[^>]*href=["']([^"']*page=(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    var match;
    while ((match = anchorPattern.exec(String(html || "")))) {
      var label = decodeHtml(match[3]).replace(/<[^>]+>/g, " ").trim();
      if (/next/i.test(label)) {
        return Number(match[2]);
      }
    }
    return null;
  }

  function parseIndex(html) {
    var tagTypes = extractTagTypes(String(html || ""));
    var rawPosts = extractRegisteredPosts(String(html || ""));
    var seen = {};
    var posts = [];
    rawPosts.forEach(function (post) {
      if (seen[post.id]) {
        return;
      }
      seen[post.id] = true;
      posts.push(normalizePost(post, tagTypes));
    });
    return {
      tagTypes: tagTypes,
      posts: posts,
      nextPage: extractNextPage(html)
    };
  }

  return {
    parseIndex: parseIndex,
    extractTagTypes: extractTagTypes,
    extractRegisteredPosts: extractRegisteredPosts,
    extractNextPage: extractNextPage,
    normalizePost: normalizePost,
    normalizeJsonPosts: normalizeJsonPosts,
    tagTypesFromTagRecords: tagTypesFromTagRecords,
    mergeTagTypes: mergeTagTypes,
    tagTypeFromCode: tagTypeFromCode,
    normalizeTagQuery: normalizeTagQuery,
    titleize: titleize
  };
});
