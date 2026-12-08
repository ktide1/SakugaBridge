"use strict";

var assert = require("assert");
var fs = require("fs");
var https = require("https");
var os = require("os");
var path = require("path");
var parser = require("../js/parser.js");

function get(url, accept) {
  return new Promise(function (resolve, reject) {
    https.get(url, {
      headers: {
        "User-Agent": "SakugaBridge/0.3 (preview cache validation)",
        "Accept": accept
      }
    }, function (response) {
      var chunks = [];
      response.on("data", function (chunk) {
        chunks.push(chunk);
      });
      response.on("end", function () {
        if (response.statusCode !== 200) {
          reject(new Error("HTTP " + response.statusCode));
          return;
        }
        resolve(Buffer.concat(chunks));
      });
      response.on("error", reject);
    }).on("error", reject);
  });
}

(async function () {
  var html = await get("https://www.sakugabooru.com/post?page=2", "text/html");
  var post = parser.parseIndex(html.toString("utf8")).posts[0];
  var jpeg = await get(post.previewUrl, "image/*");
  var destination = path.join(os.tmpdir(), "sakugabridge-preview-test.jpg");
  try {
    fs.writeFileSync(destination, jpeg);
    var saved = fs.readFileSync(destination);
    assert(saved[0] === 0xff && saved[1] === 0xd8 && saved[2] === 0xff);
    console.log("Preview cache test passed for post #" + post.id + ".");
  } finally {
    if (fs.existsSync(destination)) {
      fs.unlinkSync(destination);
    }
  }
})().catch(function (error) {
  console.error(error);
  process.exitCode = 1;
});
