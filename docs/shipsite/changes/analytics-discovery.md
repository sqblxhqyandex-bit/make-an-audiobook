# 统计接入发现与交接

基准：`29fd341e153971532fe8568d95b6fde6b50db07a`。本报告只基于本次提供的仓库快照，不代表线上响应或部署设置已经验证。

## 页面与现有入口

这是静态 Cloudflare Pages 快照，不是 Next.js 应用：README 明确说仓库包含部署资产及 Pages Worker，而非完整源码构建流水线。因此需求中的 React layout、`use client` 和 `useEffect` 在当前快照中没有可直接接入的位置，需要先确认静态站等价实现是否获批。

已提供内容的普通页面（例如 `404.html`、`studio.html`、`guide.html`、`pricing.html`、隐私及指南页面）在各自的 footer 中重复 `data-analytics-config`，并引用共享的 `/analytics.js`；这不是一个可修改一次即覆盖所有页面的 HTML layout。索引还列出首页、格式转换页和其他页面，但并非所有索引项的文件内容都随本次上下文提供，实施前须逐页核对 `index.html`、其余根目录 HTML 和 `guide/*.html` 是否加载同一入口。`account.html` 和 `admin.html` 使用各自的模块，没有这个 footer；`analytics-frame.html` 是内部 iframe 文档，不应作为普通页面重复计数。若要求全站覆盖，必须明确这些例外的处理，并检查每个独立 HTML 的入口；若仅要求首页，仍须核对首页实际引用。

`analytics.js` 从页面内嵌配置读取供应商信息，并以 `audiobook-analytics-consent` 控制可撤销的可选统计。GA4 在同源 `analytics-frame.html` / `analytics-frame.js` 中初始化；Clarity 在主页面按固定版本下载、校验哈希并应用遮罩，Plausible 通过事件接口发送。现有页面内嵌 GA4/Clarity ID 和其他供应商配置；不得把这些复制为新接入的配置来源。`privacy.html#optional-analytics` 承诺默认关闭、遮罩和撤销。需求中的无条件标准标签与这些隐私行为存在实质冲突，实施前须由负责人确认如何协调，避免重复加载、重复事件或泄露书籍数据。

## CSP 和路由

`_headers` 的全站规则只有 COOP/COEP，没有 CSP。`analytics-frame.html` 有 meta CSP，限制图片、frame 和表单；它不声明 `script-src` 或 `connect-src`。已提供的 `server-source/worker.mjs` / `_worker.js` 路由账户、认证及 Waffo，并未为静态页面设置 CSP；`_routes.json` 仅将认证、账户、管理和 Waffo 路径送入 Worker。不能据此断言线上没有 Cloudflare 仪表盘、代理或未提供 HTML 中的 CSP：须检查正式及预览响应头和各页面 meta。若存在 CSP，应在真正生效的位置同时检查 `script-src`、`connect-src` 等供应商所需指令，按需求允许 Google Tag Manager、Google Analytics、Clarity、Cloudflare Insights 及配置中的 Plausible 脚本主机，而不是覆盖既有策略。

`/api/_site/events` 不在 `_routes.json` 的 Worker include 中，且提供的 Worker 入口没有该处理分支。现有统计自定义事件通过供应商或 iframe 发送，Waffo 的 `payment_events` 是支付事件而不是站点统计。因此快照中没有本站该事件端点的实现；线上是否由外部平台提供及 POST 的实际响应未知。仅当确认事件服务属于本次交付时才设计路由，不应凭空创建一个成功响应。

## 配置和环境前提

文件索引没有 `lib/site-config.json`，本次也没有其内容；需求称 Shipsite 根据所有者设置维护 `analyticsTags`，并给出了当前 GA4 和 Clarity 值，但仓库快照不能证明文件何时生成、是否进入 Pages 输出目录、或浏览器能否访问它。必须向部署负责人确认注入时机、路径、输出及缓存更新方式。建议读取该文件的 `analyticsTags`，按键存在与否处理，不将 ID 写进组件或环境变量；如果使用浏览器 fetch，须确认部署确实公开该文件且不会被 SPA/404 回退替代。Plausible 的脚本地址也只能来自配置。

静态 JS 不能直接读取构建进程的 `NEXT_PUBLIC_BUILD_ENV`；提供的快照没有证明该变量被传递到 Pages 输出。可靠方案须由部署系统在每次构建中提供明确的 `NEXT_PUBLIC_BUILD_ENV=production`，将其安全传递给浏览器，并保证预览构建不是 production；缺失或未知值一律关闭。还须验证生产构建产物不会被直接复用于预览，否则仅构建时标识不能保证预览不加载标签。`admin.html` 的固定 `data-account-environment`、Waffo 的 `WAFFO_ENV` 和 `AUTH_ORIGIN` 都不是已验证的站点构建环境标识，不应借用。配置交付与生产/预览隔离均为实施阻碍，需获得部署证据后再接入。

## QA 交接

需求要求交付前调用 `run_qa_checks`，其数据行检查路由和代码是否读取 `analyticsTags`；本次执行环境未提供该工具、命令签名或可执行入口，无法给出可信的调用参数，也无法运行。请由 Shipsite 运行时提供调用方式并在实现后执行，保存原始数据行；不要把它等同于仓库测试。

建议额外检查：对正式与预览分别检查首页和代表性静态页面的响应 CSP、脚本网络请求及可选键；变更配置后确认实际读取新值；缺失配置、缺失环境值和预览均不加载标签；检查现有同意、撤销及敏感数据遮罩，并避免双重 pageview。若确认事件端点属于交付，使用已批准的请求体验证 `POST /api/_site/events` 的状态和响应。仓库中 `server-source/package.json` 提供 `npm test`（在 `server-source` 目录，需先具备依赖），但它测试账户和支付，不验证统计或部署。以上均为后续检查建议，不表示已经执行。
