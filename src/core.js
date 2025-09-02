const fs = require("fs-extra");
const path = require("path");
const fetch = require("node-fetch");

// ---------------- 工具函数 ----------------

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 扁平化 config，提取所有文件任务
 */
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

/**
 * 单文件下载（支持断点续传 & 重试）
 */
async function downloadFile({
  url, // 文件url
  dest, // 文件保存路径
  retries = 3, // 重试次数
  delayMs = 1000, // 重试间隔
  onSuccess = () => {}, // 文件下载成功
  onError = () => {}, // 文件下载失败
} = {}) {
  let lastError;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      // 如果文件已经存在，则跳过
      if (await fs.pathExists(dest)) {
        // console.log(`🔄 跳过已存在的文件: ${dest}`)
        onSuccess(dest);
        return;
      }
      await fs.ensureDir(path.dirname(dest));

      let start = 0;
      if (await fs.pathExists(dest)) {
        const stat = await fs.stat(dest);
        start = stat.size;
      }

      const headers = start > 0 ? { Range: `bytes=${start}-` } : {};
      const response = await fetch(url, { headers });

      const writer = fs.createWriteStream(dest, {
        flags: start > 0 ? "a" : "w",
      }); // 写入文件,如果文件存在,则追加写入,不存在则创建文件

      response.body.pipe(writer);

      await new Promise((resolve, reject) => {
        writer.on("finish", () => {
          onSuccess(dest);
          resolve();
        });
        writer.on("error", (err) => {
          onError(err);
          reject(err);
        });
      });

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

/**
 * 批量下载（带并发 & 总体进度）
 */
async function downloadBatch({
  tasks, // 任务列表
  concurrency = 10, // 并发数
  retries = 3, // 重试次数
  delayMs = 2000, // 重试间隔
  onProgress = () => {}, // 文件下载进度
  onSuccess = () => {}, // 文件下载成功
  onError = () => {}, // 文件下载失败
  onEnd = () => {}, // 总体下载进度
} = {}) {
  let completed = 0;
  const startTime = Date.now();
  async function runTask(task) {
    try {
      await downloadFile({
        url: task.url,
        dest: task.dest,
        retries,
        completed,
        delayMs,
        onProgress,
        onSuccess,
        onError,
      });
      completed++;
      onProgress({
        url: task.url,
        progress: Number((completed / tasks.length).toFixed(2)), // 下载进度
        percent: Number(((completed / tasks.length) * 100).toFixed(2)), // 下载进度百分比
        completed, // 已下载数量
        total: tasks.length, // 总下载数量
        count: `${completed}/${tasks.length}`, // 已下载/总下载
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
    progress: Number((completed / tasks.length).toFixed(2)), // 下载进度
    percent: Number(((completed / tasks.length) * 100).toFixed(2)), // 下载进度百分比
    completed, // 已下载数量
    total: tasks.length, // 总下载数量
    count: `${completed}/${tasks.length}`, // 已下载/总下载
    time: (Date.now() - startTime) / 1000, // 耗时,单位秒
    isAllSuccess: completed === tasks.length, // 是否全部下载成功
  });
}

/**
 * 开始下载
 * @param {Array} config 配置
 * @param {Object} options 选项
 * @param {string} options.baseDir 保存目录
 * @param {number} options.concurrency 并发数
 * @param {number} options.retries 重试次数
 * @param {number} options.delayMs 重试间隔
 * @param {Function} options.onProgress 文件下载进度
 * @param {Function} options.onSuccess 文件下载成功
 * @param {Function} options.onError 文件下载失败
 * @param {Function} options.onEnd 总体下载进度
 */
async function startDownload(config, options) {
  // 判断config是不是字符串
  if (typeof config === "string") {
    config = await fetch(config, {
      headers: {
        "Content-Type": "application/json",
      },
    });
    config = await config.json();
  }
  const tasks = extractTasks(config, options.baseDir);
  console.log(`共提取到 ${tasks.length} 个文件任务`);
  await downloadBatch({
    tasks,
    ...options,
  });
}

module.exports = {
  startDownload,
};
