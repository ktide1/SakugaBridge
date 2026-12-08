"use strict";

var assert = require("assert");
var fs = require("fs");
var parser = require("../js/parser.js");

var fixture = process.argv[2] ||
  "G:\\clair\\saveweb2zip-com-www-sakugabooru-com\\index.html";
var html = fs.readFileSync(fixture, "utf8");
var result = parser.parseIndex(html);

assert(result.posts.length >= 40, "Expected at least 40 registered posts");
assert(result.posts[0].id, "Expected a post ID");
assert(/^https:\/\/www\.sakugabooru\.com\/data\//.test(result.posts[0].fileUrl));
assert(result.posts.some(function (post) {
  return post.animeTag === "chrono_crusade";
}), "Expected Chrono Crusade grouping");
assert(!result.posts.some(function (post) {
  return post.animeTag === "order:random";
}), "Search controls must not become anime sections");
assert(result.posts.some(function (post) {
  return post.animeTag === "x-men_97";
}), "Expected fallback grouping for X-Men 97");
assert(result.nextPage === 2, "Expected the saved index to link to page 2");

var tricky = parser.parseIndex(
  '<script>Post.register({"id":99,"tags":"impact_(animation) animated",' +
  '"file_url":"https://www.sakugabooru.com/data/test.mp4","file_ext":"mp4"});</script>'
);
assert(tricky.posts.length === 1, "Parentheses inside JSON strings must not truncate posts");

console.log("Parser tests passed for " + result.posts.length + " posts.");
