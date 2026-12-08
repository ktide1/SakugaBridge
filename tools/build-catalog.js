"use strict";

var fs = require("fs");
var path = require("path");
var parser = require("../js/parser.js");

var defaultIndex = "G:\\clair\\saveweb2zip-com-www-sakugabooru-com\\index.html";
var indexFile = process.argv[2] || defaultIndex;
var root = path.resolve(__dirname, "..");
var previewDir = path.join(root, "assets", "previews");

fs.mkdirSync(previewDir, { recursive: true });

var parsed = parser.parseIndex(fs.readFileSync(indexFile, "utf8"));
var sourceRoot = path.dirname(indexFile);

parsed.posts.forEach(function (post) {
  var previewName = post.md5 + ".jpg";
  var previewSource = path.join(sourceRoot, "images", previewName);
  if (post.md5 && fs.existsSync(previewSource)) {
    fs.copyFileSync(previewSource, path.join(previewDir, previewName));
    post.localPreview = "assets/previews/" + previewName;
  }
});

var catalog = {
  generatedAt: new Date().toISOString(),
  source: indexFile,
  posts: parsed.posts
};
var output = "window.SAKUGA_SEED = " + JSON.stringify(catalog, null, 2) + ";\n";
fs.writeFileSync(path.join(root, "js", "catalog.js"), output, "utf8");

console.log("Built catalog with " + parsed.posts.length + " posts.");
