const fs = require("fs");
const path = require("path");
const { promisify } = require("util");
const { pipeline } = require("stream");
const https = require("https");
const http = require("http");

const streamPipeline = promisify(pipeline);

// ---------------- 工具函数 ----------------

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 判断路径是否存在
async function pathExists(p) {
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

// 确保目录存在
async function ensureDir(dirPath) {
  await fs.promises.mkdir(dirPath, { recursive: true });
}

// ---------------- fetch 替代 ----------------

function nodeFetch(url, options = {}, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https") ? https : http;
    const req = client.request(
      url,
      { method: options.method || "GET", headers: options.headers || {} },
      (res) => {
        // 处理重定向 (3xx)
        if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
          if (redirectCount >= 5) {
            reject(new Error("Too many redirects"));
            return;
          }
          const location = res.headers.location;
          if (!location) {
            reject(new Error("Redirect status but no Location header"));
            return;
          }
          const newUrl = location.startsWith("http")
            ? location
            : new URL(location, url).href;
          // 递归跟随
          resolve(nodeFetch(newUrl, options, redirectCount + 1));
          return;
        }

        if (res.statusCode >= 400) {
          reject(new Error(`Request failed. Status code: ${res.statusCode}`));
          return;
        }

        // buffer 收集器
        const collectBuffer = async () => {
          const chunks = [];
          for await (const chunk of res) chunks.push(chunk);
          return Buffer.concat(chunks);
        };

        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          statusText: res.statusMessage,
          headers: res.headers,
          url,
          body: res,
          async json() {
            const buf = await collectBuffer();
            return JSON.parse(buf.toString("utf8"));
          },
          async text() {
            const buf = await collectBuffer();
            return buf.toString("utf8");
          },
          async buffer() {
            return await collectBuffer();
          },
          async arrayBuffer() {
            const buf = await collectBuffer();
            return buf.buffer.slice(
              buf.byteOffset,
              buf.byteOffset + buf.byteLength
            );
          },
        });
      }
    );

    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

// ---------------- 配置解析 ----------------

function extractTasks(config, baseDir) {
  const tasks = [];
  function walk(node, currentDir) {
    if (node.type === "file") {
      tasks.push({
        url: node.path,
        dest: path.join(currentDir, node.name),
      });
    } else if (node.type === "directory" && node.children) {
      const dir = path.join(currentDir, node.name);
      node.children.forEach((child) => walk(child, dir));
    }
  }
  config.forEach((root) => walk(root, baseDir));
  return tasks;
}

// ---------------- 下载核心 ----------------

async function downloadFile({
  url,
  dest,
  retries = 3,
  delayMs = 1000,
  onSuccess = () => {},
  onError = () => {},
} = {}) {
  let lastError;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      // 如果文件已经存在，则跳过
      if (await pathExists(dest)) {
        onSuccess(dest);
        return;
      }
      await ensureDir(path.dirname(dest));

      let start = 0;
      if (await pathExists(dest)) {
        const stat = await fs.promises.stat(dest);
        start = stat.size;
      }

      const headers = start > 0 ? { Range: `bytes=${start}-` } : {};
      const response = await nodeFetch(url, { headers });

      const writeStream = fs.createWriteStream(dest, {
        flags: start > 0 ? "a" : "w",
      });

      await streamPipeline(response.body, writeStream);

      onSuccess(dest);
      return;
    } catch (err) {
      lastError = err;
      console.warn(
        `⚠️ 下载失败 [${attempt}/${retries}] ${url}，错误: ${err.message}`
      );
      onError(err);
      if (attempt < retries) {
        await sleep(delayMs);
      }
    }
  }
  throw lastError;
}

async function downloadBatch({
  tasks,
  concurrency = 10,
  retries = 3,
  delayMs = 2000,
  onProgress = () => {},
  onSuccess = () => {},
  onError = () => {},
  onEnd = () => {},
} = {}) {
  let completed = 0;
  const startTime = Date.now();

  async function runTask(task) {
    try {
      await downloadFile({
        url: task.url,
        dest: task.dest,
        retries,
        delayMs,
        onSuccess,
        onError,
      });
      completed++;
      onProgress({
        url: task.url,
        progress: Number((completed / tasks.length).toFixed(2)),
        percent: Number(((completed / tasks.length) * 100).toFixed(2)),
        completed,
        total: tasks.length,
        count: `${completed}/${tasks.length}`,
      });
    } catch (error) {
      onError(error);
      completed--;
    }
  }

  const queue = [...tasks];
  const workers = new Array(concurrency).fill(null).map(async () => {
    while (queue.length > 0) {
      const task = queue.shift();
      await runTask(task);
    }
  });
  await Promise.all(workers);

  onEnd({
    progress: Number((completed / tasks.length).toFixed(2)),
    percent: Number(((completed / tasks.length) * 100).toFixed(2)),
    completed,
    total: tasks.length,
    count: `${completed}/${tasks.length}`,
    time: (Date.now() - startTime) / 1000,
    isAllSuccess: completed === tasks.length,
  });
}

async function download(
  config,
  options = {
    baseDir: "./download",
    concurrency: 10,
    retries: 3,
    delayMs: 1000,
    onStart: () => {},
    onProgress: () => {},
    onSuccess: () => {},
    onError: () => {},
    onEnd: () => {},
  }
) {
  if (typeof config === "string") {
    options.onStart({ msg: "正在加载配置文件..." });
    let res = await nodeFetch(config, {
      headers: { "Content-Type": "application/json" },
    });
    config = await res.json();
  }

  const tasks = extractTasks(config, options.baseDir);
  options.onStart({
    msg: `配置文件加载完成，共提取到 ${tasks.length} 个文件任务`,
  });

  await downloadBatch({ tasks, ...options });
}

function isNeedDownload(baseDir) {
  return !fs.existsSync(baseDir);
}

module.exports = {
  download,
  isNeedDownload,
};
