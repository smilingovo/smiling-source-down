const { terser } = require("rollup-plugin-terser");
const commonjs = require("@rollup/plugin-commonjs");

module.exports = {
  input: "index.js",
  output: {
    file: "dist/index.js",
    format: "cjs",
    exports: "auto", // 添加这行
  },
  external: ["path", "fs", "util", "stream", "https", "http"], // 明确声明所有外部依赖
  plugins: [commonjs(), terser()],
};
