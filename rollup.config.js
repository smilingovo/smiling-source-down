const { terser } = require("rollup-plugin-terser");
const commonjs = require("@rollup/plugin-commonjs");

module.exports = {
  input: "index.js",
  output: {
    file: "dist/index.js",
    format: "cjs",
    exports: "auto", // 添加这行
  },
  external: ["fs-extra", "path", "node-fetch"], // 添加这行
  plugins: [commonjs(), terser()],
};
