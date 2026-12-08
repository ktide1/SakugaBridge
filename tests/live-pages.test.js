"use strict";

var assert = require("assert");
var https = require("https");
var parser = require("../js/parser.js");

function fetchPage(url) {
  return new Promise(function (resolve, reject) {
    https.get(url, {
      headers: {
        "User-Agent": "SakugaBridge/0.3 (pagination validation)",
        "Accept": "text/html"
      }
    }, function (response) {
      var body = "";
      response.on("data", function (chunk) {
        body += chunk.toString("utf8");
      });
      response.on("end", function () {
        if (response.statusCode !== 200) {
          reject(new Error("HTTP " + response.statusCode));
          return;
        }
        resolve(parser.parseIndex(body));
      });
      response.on("error", reject);
    }).on("error", reject);
  });
}

(async function () {
  var first = await fetchPage("https://www.sakugabooru.com/post?page=1");
  var second = await fetchPage("https://www.sakugabooru.com/post?page=2");
  var ids = {};
  first.posts.concat(second.posts).forEach(function (post) {
    ids[post.id] = true;
  });

  assert.strictEqual(first.posts.length, 40, "Page 1 should contain 40 posts");
  assert.strictEqual(second.posts.length, 40, "Page 2 should contain 40 posts");
  assert.strictEqual(first.nextPage, 2, "Page 1 should link to page 2");
  assert.strictEqual(second.nextPage, 3, "Page 2 should link to page 3");
  assert.strictEqual(Object.keys(ids).length, 80, "Adjacent pages should contain distinct posts");
  console.log("Live pagination test passed: 80 unique posts across two pages.");
})().catch(function (error) {
  console.error(error);
  process.exitCode = 1;
});
