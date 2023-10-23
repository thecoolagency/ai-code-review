"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
var rollup_plugin_esbuild_1 = __importDefault(require("rollup-plugin-esbuild"));
var rollup_1 = require("rollup");
var plugin_commonjs_1 = __importDefault(require("@rollup/plugin-commonjs"));
var plugin_node_resolve_1 = __importDefault(require("@rollup/plugin-node-resolve"));
exports.default = (0, rollup_1.defineConfig)([
    {
        input: 'middleware.ts',
        output: {
            file: 'dist/middleware.js',
            format: 'esm',
            inlineDynamicImports: true,
            sourcemap: true,
        },
        plugins: [(0, rollup_plugin_esbuild_1.default)(), (0, plugin_commonjs_1.default)(), (0, plugin_node_resolve_1.default)()],
    },
    {
        input: 'src/bot.ts',
        output: {
            dir: 'dist/lib/',
            format: 'esm',
            inlineDynamicImports: false,
            sourcemap: true,
        },
        plugins: [(0, rollup_plugin_esbuild_1.default)({ include: 'src/*.ts' })],
    },
    {
        input: 'src/index.ts',
        output: {
            dir: 'dist/',
            format: 'esm',
            inlineDynamicImports: false,
            sourcemap: true,
        },
        plugins: [(0, rollup_plugin_esbuild_1.default)()],
    },
    {
        input: ['api/github/webhooks/index.ts'],
        output: {
            dir: 'dist/api/github/webhooks',
            format: 'esm',
            sourcemap: true,
        },
        plugins: [(0, rollup_plugin_esbuild_1.default)()],
    },
]);
