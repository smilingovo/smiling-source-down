const path = require("path");
const url = "https://unpkg.com/smiling-source-list@latest/src/monaco.json";
const { download } = require("../dist/index");
download(url, {
  baseDir: path.resolve(__dirname, "../download"),
  concurrency: 30,
  retries: 3,
  delayMs: 1000,
  onStart: (start) => {
    console.log("start", start);
  },
  onProgress: (progress) => {
    console.log("progress", progress);
  },
  onSuccess: (success) => {
    console.log("success", success);
  },
  onError: (error) => {
    console.log("error", error);
  },
  onEnd: (end) => {
    console.log("end", end);
  },
});
