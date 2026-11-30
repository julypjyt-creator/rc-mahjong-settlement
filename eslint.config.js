/**
 * ESLint flat config —— 微信小程序 + 云函数混合项目
 *
 * 设计原则
 * 1. 只开「抓 bug」规则，不开格式化规则（缩进/分号/引号留给编辑器），
 *    避免一次跑出几千条无意义告警、最后没人看。
 * 2. 三类运行环境分开声明 globals，防止串环境：
 *    - 小程序端：有 wx/Page/Component，没有 process
 *    - 云函数  ：有 process/require('wx-server-sdk')，没有 wx
 *    这样「在小程序页面里误用 node API」或「在云函数里误用 wx」都会被 no-undef 抓出来。
 * 3. 忽略 node_modules / dist / miniprogram_npm：依赖与构建产物不 lint。
 *
 * 运行：npm run lint       （只报告）
 *      npm run lint:fix   （自动修可修的）
 */

const js = require('@eslint/js')
const globals = require('globals')

/**
 * 微信小程序宿主注入的全局 API（只读）
 * 注意：console / setTimeout 属于「宿主环境」而非 JS 语言内置，
 * 不在 globals.builtin 里，必须显式声明，否则会被 no-undef 误报。
 */
const MINIPROGRAM_GLOBALS = {
  // 应用 / 页面 / 组件构造器
  wx: 'readonly',
  App: 'readonly',
  Page: 'readonly',
  Component: 'readonly',
  Behavior: 'readonly',
  // 运行时 API
  getApp: 'readonly',
  getCurrentPages: 'readonly',
  requirePlugin: 'readonly',
  requireMiniProgram: 'readonly',
  // 注入对象
  __wxConfig: 'readonly',
  WeixinJSBridge: 'readonly',
  // 宿主提供的定时器与调试
  console: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
}

/**
 * 核心规则集（小程序端与云函数共用）
 * 基线规则来自 js.configs.recommended，这里只做「按项目现状微调」。
 */
const BUG_RULES = {
  // 未使用变量 / 参数：降为 warn（存量代码可能有），但保留提示
  'no-unused-vars': [
    'warn',
    {
      args: 'after-used',
      // 云函数标准签名是 (event, context)，定时触发两者都不用；
      // 这类「签名约定」不算问题，避免刷屏。真正漏用的局部变量仍会报。
      argsIgnorePattern: '^(event|context|_)$',
      caughtErrors: 'none',
      ignoreRestSiblings: true,
    },
  ],
  // 空代码块：允许空 catch（`catch (e) {}` 是常见有意的降级写法）
  'no-empty': ['warn', { allowEmptyCatch: true }],
  // while (true) 这类循环不报，只报真正的常量条件
  'no-constant-condition': ['error', { checkLoops: false }],
  // Object.prototype.hasOwnProperty.call(obj, k) 是安全写法，直接调 obj.hasOwnProperty 才提示
  'no-prototype-builtins': 'warn',
  // 宽松相等：smart 模式只在两边类型不同且无意义时报（`== null` 视为合法惯用法）
  eqeqeq: ['warn', 'smart'],
  // var：默认关闭。存量 700+ 处 var 大多是 tsc 历史编译产物，开启后会淹没真 bug。
  // 想临时检查：npm run lint -- --rule '{"no-var":"warn"}'
  'no-var': 'off',
  // 能 const 就别 let（存量少，保留）
  'prefer-const': 'warn',
  // throw '字符串' 会丢掉堆栈，禁止
  'no-throw-literal': 'warn',
  // 下面四条是「存量代码的既成写法」，降为 warn，避免 lint 一跑就红：
  //   no-redeclare         —— 历史 tsc 产物里 var 重复声明，行为无影响
  //   no-useless-assignment —— 死存储，多为「先赋默认值再覆盖」
  //   no-self-assign       —— 自赋值残留
  //   no-control-regex     —— scripts 里 \x1b 做终端配色，是有意的
  // 真正会炸的一类（no-const-assign / no-undef / no-unreachable）仍然是 error。
  'no-redeclare': 'warn',
  'no-useless-assignment': 'warn',
  'no-self-assign': 'warn',
  'no-control-regex': 'warn',
  // 漏留的 debugger
  'no-debugger': 'warn',
  // 小程序与云函数都大量用 console 打日志，不算问题
  'no-console': 'off',
}

module.exports = [
  // ---- 0. 忽略范围 ----
  {
    name: 'ignores',
    ignores: [
      'node_modules/**',
      'dist/**',
      'miniprogram_npm/**',
      'cloud/functions/*/node_modules/**',
      'assets/**',
      'docs/**',
    ],
  },

  // ---- 基础基线：JS 官方推荐规则（抓真 bug 的主力）----
  js.configs.recommended,

  // ---- 配置文件自身（Node 环境，用 require / module.exports）----
  {
    name: 'config-file',
    files: ['eslint.config.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.builtin, ...globals.node },
    },
  },

  // ---- 1. 小程序端（页面 / 组件 / 工具 / 服务）----
  {
    name: 'miniprogram',
    files: [
      'app.js',
      'pages/**/*.js',
      'components/**/*.js',
      'utils/**/*.js',
      'services/**/*.js',
      'types/**/*.js',
    ],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.builtin,
        ...globals.commonjs,
        ...MINIPROGRAM_GLOBALS,
      },
    },
    rules: BUG_RULES,
  },

  // ---- 2. 云函数（Node.js 运行时，走 wx-server-sdk）----
  {
    name: 'cloud-functions',
    files: ['cloud/functions/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.builtin,
        ...globals.node,
      },
    },
    rules: BUG_RULES,
  },

  // ---- 3.5 装配 / 部署脚本（Node 环境，不跑在小程序里）----
  {
    name: 'project-scripts',
    files: ['scripts/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.builtin, ...globals.node },
    },
    rules: BUG_RULES,
  },

  // ---- 3.6 环境配置（Node 环境，module.exports）----
  {
    name: 'env-config',
    files: ['config/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.builtin, ...globals.node },
    },
    rules: BUG_RULES,
  },

  // ---- 3. 离线测试脚本（Node 环境，手写断言）----
  {
    name: 'offline-tests',
    files: ['test/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.builtin,
        ...globals.node,
      },
    },
    rules: BUG_RULES,
  },
]
