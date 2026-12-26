/* The browser the page tests drive, in one place. Name an executable in
   CHROME_PATH (the variable the server's renderer reads too) to choose one;
   otherwise the usual Chrome or Edge of this system is used. The folder a test
   hands the browser as --user-data-dir is made under the temporary folder of
   the system, wherever that is. */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch (error) {
    return false;
  }
}

/* "" when there is none, for a test that leaves out what needs a browser */
function find() {
  const named = process.env.CHROME_PATH || process.env.BROWSER_PATH;
  if (named) {
    if (!isFile(named)) throw new Error("CHROME_PATH / BROWSER_PATH 指向的文件不存在：" + named);
    return named;
  }
  /* older tests read these two; a system may set BROWSER to a browser without
     a DevTools protocol, so it counts only when it names a file */
  const older = [process.env.BROWSER, process.env.CHROME].find((file) => file && isFile(file));
  if (older) return older;
  const usual = process.platform === "win32"
    ? [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
      ]
    : process.platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
        ]
      /* Chrome before Chromium: on Ubuntu 23.10 and later the Chromium of the
         system does not start its sandbox for an ordinary user and ends at
         once, while Chrome starts */
      : [
          "/usr/bin/google-chrome",
          "/usr/bin/google-chrome-stable",
          "/usr/bin/chromium",
          "/usr/bin/chromium-browser"
        ];
  return usual.find(isFile) || "";
}

/* A new, empty folder for one browser run: what another run kept in the way of
   cookies and storage is not to be seen, and nothing lands in the repository. */
function profileDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

module.exports = {
  find,
  profileDir,
  /* read as a property, so that a test with no browser stops at once with the
     reason, and not with a failed spawn once its server is already up */
  get executable() {
    const found = find();
    if (!found) throw new Error("没有找到 Chrome / Edge，请设置 CHROME_PATH");
    return found;
  }
};
