var SakugaBridge = SakugaBridge || {};

(function () {
  var BIN_NAME = "SakugaBridge";

  function escapeJson(value) {
    var text = String(value == null ? "" : value);
    var out = "";
    for (var i = 0; i < text.length; i += 1) {
      var ch = text.charAt(i);
      var code = text.charCodeAt(i);
      if (ch === "\\") {
        out += "\\\\";
      } else if (ch === '"') {
        out += '\\"';
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        out += "\\r";
      } else if (ch === "\t") {
        out += "\\t";
      } else if (code < 32) {
        out += " ";
      } else {
        out += ch;
      }
    }
    return out;
  }

  function response(ok, message, filePath, inComp) {
    return '{"ok":' + (ok ? "true" : "false") +
      ',"inComp":' + (inComp ? "true" : "false") +
      ',"message":"' + escapeJson(message) + '"' +
      ',"filePath":"' + escapeJson(filePath || "") + '"}';
  }

  function findImportedFootage(filePath) {
    var target = new File(filePath).fsName.toLowerCase();
    for (var i = 1; i <= app.project.numItems; i += 1) {
      var item = app.project.item(i);
      if (item instanceof FootageItem && item.mainSource && item.mainSource.file) {
        if (item.mainSource.file.fsName.toLowerCase() === target) {
          return item;
        }
      }
    }
    return null;
  }

  function findOrCreateBin() {
    var root = app.project.rootFolder;
    for (var i = 1; i <= root.numItems; i += 1) {
      var item = root.item(i);
      if (item instanceof FolderItem && item.name === BIN_NAME) {
        return item;
      }
    }
    return app.project.items.addFolder(BIN_NAME);
  }

  SakugaBridge.ping = function () {
    return response(true, "Connected to After Effects " + app.version, "", false);
  };

  SakugaBridge.importClip = function (filePath, layerName, attribution, placeAtPlayhead) {
    var mediaFile = new File(filePath);
    if (!mediaFile.exists) {
      return response(false, "Downloaded media file was not found.", filePath, false);
    }
    if (!app.project) {
      return response(false, "Open a project in After Effects first.", filePath, false);
    }

    // Read the target before importing: importFile can move the active item.
    var comp = app.project.activeItem;
    if (!(comp instanceof CompItem)) {
      comp = null;
    }

    app.beginUndoGroup("Import Sakugabooru clip");
    try {
      var footage = findImportedFootage(mediaFile.fsName);
      if (!footage) {
        var options = new ImportOptions(mediaFile);
        if (!options.canImportAs(ImportAsType.FOOTAGE)) {
          return response(false, "After Effects cannot import this media format.", filePath, false);
        }
        options.importAs = ImportAsType.FOOTAGE;
        footage = app.project.importFile(options);
        try {
          footage.parentFolder = findOrCreateBin();
        } catch (_binError) {
          // The clip is still imported; it just stays at the project root.
        }
      }
      footage.comment = attribution;

      if (!comp) {
        return response(
          true,
          "Imported " + layerName + " to the project panel. Open a composition to add clips straight to a timeline.",
          mediaFile.fsName,
          false
        );
      }

      var startTime = placeAtPlayhead ? comp.time : 0;
      var layer = comp.layers.add(footage);
      layer.name = layerName;
      layer.startTime = startTime;
      layer.comment = attribution;

      try {
        var marker = new MarkerValue(attribution);
        marker.label = 1;
        // Match name, so this also works in non-English After Effects.
        layer.property("ADBE Marker").setValueAtTime(layer.inPoint, marker);
      } catch (_markerError) {
        // Comments still preserve attribution when markers are unavailable.
      }

      return response(true, "Added " + layerName + " to " + comp.name + ".", mediaFile.fsName, true);
    } catch (error) {
      return response(false, error.toString(), filePath, false);
    } finally {
      app.endUndoGroup();
    }
  };
})();
