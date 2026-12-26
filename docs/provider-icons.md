# Provider 图标维护指南

AI Registry 负责保存供应商标识。AI Gateway、Arca 和 Free 使用同一个应用目录。图标代表用户把请求交给的服务商。先核对服务商的身份，再选图。找不到可靠标识时保留空值，由客户端显示首字母。

## 先拿到可以复查的缺口

在 ai-registry 根目录，使用 Node.js 24.11 或以上版本。先同步 main 并记录基线 SHA。在工作区干净时执行以下只读审计。

```sh
git rev-parse HEAD
npm ci --ignore-scripts
npm run --silent audit:icons -- --json > /tmp/registry-icons-before.json
npm run audit:icons
```

- 审计使用签入的应用目录快照。查看源图和发布图的完整性、格式提示、缺图数和模型数排序。仅看 index 不能判断图标覆盖。一个图标可供多个 ID 共用，文件数和覆盖的供应商数分别统计。
- 先修损坏引用，再找新图。先看缺图列表中覆盖模型较多的服务，再处理新增与长尾。若发布期间 main 前进，按 ID 做增量重查。把每轮的新增、已移除和原有缺口分开，避免拿不同快照计算提升。
- 查 [来源台账](../data/models/icons/SOURCES.md) 和历史提交。按照 ID、曾用名、域名和文件名分别检索。记录上次被拒的原因，只有证据变化时才重开。不要从工作区、密钥库、代理流量或客户自建域名提取待查询清单。

```sh
id=teleai
git log --oneline -- "data/models/providers/$id" data/models/icons/SOURCES.md
git grep -inF "$id" -- data/models/icons/SOURCES.md data/models/providers
```

## 查找顺序与证据

每一步取得可信、清晰且允许使用的图标后就停。下面的来源按优先顺序核查。自动匹配只产生候选。

1. **已核实的同一品牌**。对照 provider.toml、gateway.toml、公开文档和官网。区域、计费方案和同一平台的产品入口可以复用已验证的通用厂商品牌。专属产品图标只给对应产品。两个名称相近的中转站、同一 API 协议或同一托管域名都不足以证明品牌相同。
2. **官方品牌资源**。用官网域名限定搜索，如 `site:runpod.io brand kit`、`site:品牌域名 press logo`、`品牌名 品牌规范 图标`。先看使用规范、背景、配色和允许的用途。例如 [Runpod 品牌页](https://www.runpod.io/brandkit) 给出了背景用色和下载入口。官网公开链接的代码组织也可查，核对组织验证域名、官网反向链接或官方文档中的 SDK 仓库。保存组织头像的出处，拒绝 GitHub 站点自身的 favicon。
3. **产品站和开发者文档**。从公开首页、控制台公开入口和文档分别查页面声明的 apple-touch-icon、rel=icon、manifest 的 icons 及导航品牌图。优先清晰的正方形原图。静态 CDN 图片必须保留声明它的官方页面和资源地址。最后才试标准 favicon 路径。检查站点图标是否仍是托管商或框架模板。网页里第一个名为 logo 的文件可能属于客户、支付平台或上游模型。
4. **可追溯的公开图标库**。核对 [Models.dev](https://github.com/anomalyco/models.dev) 的同 ID 和厂商文档域，或查 [LobeHub Icons](https://github.com/lobehub/lobe-icons) 与 [Simple Icons](https://github.com/simple-icons/simple-icons) 的具体品牌条目。保留包版本、实际文件、上游出处和许可说明。仅用名称归一化发现候选，另核对产品和权利人。开源包许可不授予商标权。遵守品牌指南。标识只用于识别服务提供者。
5. **停止条件**。第三方 favicon 缓存、搜索缩略图只作为线索，不能单独入库。不要批量把域名交给缓存服务。遇到登录要求、挑战页面、临时签名、归属冲突、无法验证授权或仅有模糊长字标，停止该项，保留原因。下一次只重查有新来源的项目。

本轮候选使用 LobeHub 1.107.0 的[许可](licenses/lobehub-MIT.txt)，保留版权声明。Simple Icons 16.41.0 的[CC0 许可](licenses/simple-icons-CC0.md)和[免责声明](licenses/simple-icons-DISCLAIMER.md)适用时仍需核对单项品牌权利及使用指南。

## 保存和审图

- 采集与写入分离。临时目录逐项保存 ID、公开产品页、来源类型、原图 URL、日期、字节数、SHA-256 和取舍依据，按域去重、限流、限次、逐项落盘。禁止发送令牌、Cookie、登录态或用户数据。只取公开 HTTPS，逐跳核对地址、DNS 与证书，禁止内网、元数据地址、带凭据的 URL 和短期签名参数。
- 先限制大小再解码。本轮按单图 512 KiB、单边不超过 4096 像素筛查。确认实际字节、扩展名和可解码尺寸一致。ICO 逐帧核查可用图层。SVG 拒绝脚本、事件、外部引用、嵌入网页、实体、远程字体和动画。禁止仅改后缀、把 HTML 响应当图片或执行下载的脚本。
- 先按原始摘要查重复，再按统一白底渲染对照。对跨品牌相同图、近似模板、空白和可见面积过低的候选逐个复查。把图标缩到控制台实际的 16–24 像素，并用较大预览检查归属。核对浅色底、暗色页面中的白色图标底和透明通道。拒绝挤压、失真、细长字标和无法辨认的剪裁。优先保留原始字节。
- 仅在 `data/models/icons/` 存已核实的素材。在 `data/models/providers/<id>/gateway.toml` 根字段写 `icon`，保持 version、路由、定价与认证不变。继承上游的条目参考 abacus 的 `_existing_only`。同品牌复用一个文件。每次更新一并在来源台账记录 ID、资产、官方核对页、具体资源、日期和摘要，附必要许可。不要给消费端增加映射表或在线抓取。

## 历史复盘

| 时期 | 保留下来的经验 | 现在如何复用 |
| --- | --- | --- |
| 2026 年 7–9 月 | Arca 早期批次用官网品牌包、官方组织头像和产品站图标，部分 ICO 曾转成 PNG | 查已有审计记录，优先复用原图。不能根据 URL 后缀推断文件格式 |
| 2026 年 10 月 | 同服务不同套餐复用；GMI Cloud 与其承载的模型品牌分开 | 先区分提供服务的平台和模型作者，按平台认标 |
| 2026 年 11 月 | TeleAI 从控制台取得图标；jzstoken 只有字标和通用符号，proxystacks 曾返回框架默认标 | 这些失败原因可避免下次重复误收。重新判定需要新的官方证据 |
| 2026 年 12 月 | Adaption 的 .ico 实为 PNG。Debian Inference Portal 的导航图标有官方对应，旁边还有赞助商标识 | 校验文件签名，区分产品、赞助商和客户 |
| 本次扩展 | Check Point 页面命中客户球队，Exoscale 页面命中 CERN，Parseur 页面命中 Zapier。Aqua 与 Aqua Voice 同名冲突 | 剔除这些候选；可用独立途径重找。官方域名和文件名只能证明存放位置 |

## 验证和发布

1. 在仓库根目录运行 `npm run lint`、`npm run build -- --output-dir /tmp/registry-models`、`npm test`。需要可重复对比时，在同一份公开 Models.dev 输入上加 `--source <file>`，用变更前后两次构建比较。检查 v2 索引、分片、16 个包和 icons.sha256。仅图标变更时，要确认剔除图标引用后供应商数据一致。
2. 检查 Git 差异和来源表。只提交源文件、必要的测试、文档和工具。由 Registry 的 refresh 工作流生成 dist。等产物提交落到 main，再在该提交执行离线审计，比较缺口和摘要。审计命令读取仓库 dist，不会把临时构建当作已发布版本。
3. 确认网关使用新快照。在 Providers 内置页抽查新增官网图、共享图、库图和保留空值的项目，核对图像确实加载、名称正确且没有退回字母。新图出错时先区分发布延迟、资源请求失败和图像不可解码。只有资源返回 200 仍不足以证明页面显示正常。
4. 回退时仅撤回出错的绑定，核对其他 ID 的引用后再移除孤立文件。保留异常原因和来源记录，重新生成快照并复查消费者。

## 2026-12-20 查证记录

基线为 `9b8d0449`。2,216 个 Provider 中 599 个已有图，1,617 个需要核对。此表记录会影响后续判断的案例。每次更新前重新看官网，排除的是具体素材，不永久封禁某个品牌。逐图来源和校验值见 [SOURCES.md](../data/models/icons/SOURCES.md)。

| 对象 | 证据与选择 | 再查条件 |
| --- | --- | --- |
| Scenario、Pika API Club | [Scenario 官方组织](https://github.com/scenario-labs) 验证了 scenario.com。[Pika 组织](https://github.com/Pika-Labs) 指回 pika.art，[产品公告](https://pika.art/blog/pika-api-club) 确认 API Club 属于该品牌。网站取图失败后，采用各自的组织头像 | 官网发布独立品牌包或组织迁移 |
| Runpod | [品牌页](https://www.runpod.io/brandkit) 显式链接了两个尺寸的站点图标。选清晰的大图，保留 CDN 地址与声明页面 | 视觉识别系统更新 |
| Rapid Router、Hemmingway | 核对产品域与实际图片。相同品牌的不同 ID 得到一致的原图，一份资产供多个引用 | 有独立子产品标识时重新判断 |
| Aqua、Hive、RelayGPU、Rime、Fathom | 公开库中同名或缩写的条目可能属于别的产品。核对 aquavoice.com、thehive.ai、relaygpu.com、rime.ai、fathom.global，拒绝名称匹配单独作为证据 | 图标库上游出处能指回对应品牌 |
| Evolvex、nRouter、Monid、Meldport | 页面引用了 OpenAI、Kling 或 Kimi 的图。只说明下游模型可用 | 站方提供自有图标 |
| Genomic Intelligence、Tilde、Proto.cx | partners 目录、EuropeanCommission 字标、Bank of Rwanda 属于合作方或客户 | 独立站点标识或可信的官方组织头像 |
| Beeknoee | [公开平台](https://platform.beeknoee.com/) 请求返回 403 和 HTML，无法取得合规原图 | 公开品牌页可用时再试，不绕过登录或挑战 |
| Azure AI Content Safety、Translator | 查到的文档用图有用途限制，本轮未采用。仓库历史 ICO 在白底小尺寸预览中不清晰 | 有适用于产品列表的清晰官方素材 |
| Clod、Docparser、Jevmodel、Sjinn | 曾遇到 JPEG。当前端到端只接受 PNG、SVG、WebP、ICO | 找到支持的原始格式，或另行评估转换规则 |
| 多个无关站点 | 通用星形、闪电、三角和建站平台默认图会以不同文件名反复出现。缓存服务也会返回这些图 | 提供独立证据，定向查一项。无需批量重跑缓存服务 |

图标库本轮核对版本为 [LobeHub 1.107.0](https://www.npmjs.com/package/@lobehub/icons-static-svg/v/1.107.0) 和 [Simple Icons 16.41.0](https://www.npmjs.com/package/simple-icons/v/16.41.0)。相关声明见 [LobeHub MIT](licenses/lobehub-MIT.txt)、[Simple Icons CC0](licenses/simple-icons-CC0.md) 和 [Simple Icons 免责声明](licenses/simple-icons-DISCLAIMER.md)。Models.dev 滚动更新，复查时请比对当时的 SHA-256。

## 2026-12-20 扩展结果

基线 `9b8d0449` 共 2,216 个 Provider，已有图标 599 个。此次采纳 1,011 个绑定，涉及 998 个新增资产，其余复用已验证的资产。完成后覆盖 1,610 个 Provider，剩余 606 个，其中 400 个无候选，206 个有候选但未采纳。未采纳项保留字母回退，后续按上表的证据条件复查。

用同一份 Models.dev 输入（SHA-256 `2d12c4f40c72938036c7d05f2a617b466afe0521e1c4a8545261009fbefbeae9`）比较前后目录。Provider 和模型数量保持 2,216 和 33,902。37 个原先没有本地覆盖的条目按现有编译规则新增 `sources` 中的 `overlay` 标记，其余非图标字段一致。完整性检查无损坏，历史格式提示 10 个，本轮无新增。逐项来源、资源地址和摘要见 [SOURCES.md](../data/models/icons/SOURCES.md)。

## 2026-12-20 第二轮结果

本轮新增 118 家的图标绑定，涉及 1,770 条 Provider 模型记录。前 40 家中采纳 16 家，覆盖 1,452 条记录。剩余 488 家继续使用字母回退。来源、归属证据和 SHA-256 见 [SOURCES.md](../data/models/icons/SOURCES.md)。

## 第二轮复查：先看模型覆盖，再找独立证据

以 `43f036ab` 的 606 个空缺为固定样本，按每个 Provider 的模型记录数排序。前 40 家占 3,304 / 5,280 条，约 62.6%。同一个基础模型在不同提供商处分别计数。查证记录要区分「未获得公开素材」「找到但无法证实」「已确认却不适合小尺寸显示」。同一候选在多处出现时检查是否为共用模板。

| 新的查找路径 | 如何核对 | 本轮复查结果 |
| --- | --- | --- |
| 官方 SDK 的包路径和代码组织 | 先看官网安装示例和源码链接，再核对组织主页、厂商域名与头像。反向发现的组织还需检查项目署名、官网和发布者 | [RunAPI SDK](https://runapi.ai/sdk) 的 Go 示例指向 [runapi-ai](https://github.com/runapi-ai)。[Beeknoee 开源项目](https://github.com/beeknoee/agent-hive) 将项目署名链接到 beeknoee.com。本轮未用 reAPI 及 FastInfra 的同名个人账号头像 |
| 博客、帮助中心与产品子页 | 首页只有脚本或响应不完整时，找同站有完整 HTML 的页面。单独检查 CMS 的站点图、导航品牌、客户徽标和文章插图 | [Qora 官方博客](https://qoraapi.com/blog/openai-compatible-api-guide/) 明确声明了 192 像素站点图。它是横排字标，小尺寸文字偏小 |
| 同一页面的多个图标版本 | 除 favicon.ico 外检查 apple-touch-icon、manifest 的 icons、单独的 icon.svg，按真实字节、尺寸、背景和可读性选择。manifest 相对地址从清单本身解析 | DocsBot 用较清晰的触屏图。Acapela 两个 ID 的官方站点声明了同一文件，复用同一资产 |
| 内联图、JSON-LD 与配色 | 查 rel=icon 的 data URI、Organization.logo 和 sameAs。只解码原始资源，先排除横幅与无关链接。检查 SVG 的 prefers-color-scheme 规则和控制台固定白底 | COCO API 有内联图，深色环境下主体接近白色，暂缓收录。YisamaAPI 的首页、导航和结构化数据都指定了同一张图，但摘要与多家无关站点相同，按模板排除 |
| 产品名与品牌名不同 | 先找厂商官方产品页，再回查图标库的具体品牌和版本。核对图案、归属与原始资源，避免把同集团其他产品的图标拿来代替 | [腾讯云机器翻译](https://cloud.tencent.com/product/tmt) 与 [LangSmith LLM Gateway](https://www.langchain.com/langsmith/llm-gateway) 分别核对到 Tencent Cloud 和 LangSmith，使用前述固定版本的 LobeHub 素材 |

后续优先重查 Maxlayer 的静态品牌资源、FastInfra 独立标识、COCO API 的白底版本和 reAPI 的官方产品图。只要站点还是相同的通用模板、同一份无效响应或同一张缺乏归属证据的图，就保留空值。发布后用上述代表样本核对图片是否可见，再用一个暂缓采纳的条目确认字母回退。

## 第三轮复查（2026-12-20）

从 `f15079e8` 的 488 个空缺开始。本轮确认 242 个绑定，覆盖 1,165 条供应商模型记录，同一模型在不同平台分别计数。按固定输入，覆盖从 1,728 / 2,216 增至 1,970 / 2,216，仍有 246 项留空。95% 需要 2,106 个已核实的绑定。自建模板和没有合格素材的条目仍计入分母，禁止用框架图、模型作者标识、临时字母或人工合成图充数。

### 本轮有效的查找办法

- **检查被采集规则误排除的公开图标**。先比对站点最终域、声明位置和文件签名。带版本号的 Next.js 资源、独立 CDN、Mintlify 的租户定制图和页面内嵌的 data URI 也能提供证据。保留引用页面和最终资源地址。若域名、证书、访问权限或签名参数无法核实，只记录缺口。
- **复查原始站点与公开文档**。上次导出的 CSV 为保护隐私过滤过部分网址，遇到空地址时应回到公开 Registry 数据核对主页或文档。无法从页面确认用途的 API、用户后台和认证地址不作采集入口。使用产品文档的触屏图、清单和页头标志交叉印证。TextRazor 的红色文件标记看起来像模板，但官网完整字标含有同样的红色折角和齿轮。相反，GitBook 默认图以及模型示例里的厂商图一律排除。
- **扩展到提供商自己的代码和模型组织**。核对组织身份、反向域名与项目产品线。例如 [World Labs](https://huggingface.co/worldlabs) 和 [Miðeind](https://huggingface.co/mideind) 的组织资料可与品牌官网相互核对。检查头像的实际格式，有些 .jpeg 或 .png 地址返回 WebP。遇到名称相似却指向不同厂商的组织，保留空值。例如 [Union AI 服务](https://europeanailab.eu/) 与 union.ai 不能仅凭名称相配。
- **按具体服务判断能否共享**。[Magnific 官方更名公告](https://www.magnific.com/ai/docs/freepik-is-now-magnific) 证实 Freepik 与 Magnific 的关系，已有图即来自 Magnific 文档。两个 Tartu 条目使用 [TartuNLP 同一翻译服务](https://github.com/TartuNLP/translation-api)。复用时核对真实服务地址和摘要，不把母集团所有产品自动映射成同一个标识。

### 文件格式与显示

本轮有 16 项仅转换文件格式，原始摘要和转换方式记在 [来源台账](../data/models/icons/SOURCES.md)。原始 JPEG 按原尺寸解码为 PNG，逐像素对比解码数据。对受系统配色影响、在固定白底可能不可见的独立 SVG，先检查没有活动内容和外部依赖，再通过 sharp / librsvg 以默认浅色、内在尺寸导出 PNG，不修改路径、不重绘、不裁切。COCO API 的原始 SVG 由产品页内嵌，台账记录声明页面及解码后的原始摘要。原图与输出文件的摘要分别用于核对来源和验证发布。

复查时优先处理仍然缺少图标且模型数较多的供应商。Maxlayer 的公开入口存在 TLS 握手问题，FastInfra 尚缺独立品牌标识，reAPI 的同名个人账号不能作为组织证据。只有找到新的厂商资料或原入口恢复后再尝试。每轮按同一份上游输入比较模型与连接字段，并在发布后抽查图片实际显示及未入选项的字母回退。

## 第四轮复查（2026-12-20）

以 `71cdd36f` 为基线。自第三轮以来新增 6 家，形成 252 个待核对条目。先比对当前远端 ID 集合，再计算目标。2,222 家的 95% 需要至少 2,111 个有效引用。单独统计新增供应商和原缺口，避免在不同分母上计算进展。

### 能补回的遗漏

- 查产品文档的 head、触屏图和文档站点的自定义标志。Geek Hub、DreamTo 可以在正式文档中核对各自图标。Phonic 的 favicon.ico 实际是 SVG，按真实文件类型保存。
- 对照官网明确声明的原始媒体路径。Restb.ai 的 WordPress 图片链接给出了原站文件路径，核对同一张原图后保留出处。只有官网声明过并可回溯的文件才使用。
- 从开发者组织的项目回查品牌。核对 [PixAI 的组织](https://github.com/pixai-art)、[SLNG 的项目](https://github.com/slng-ai/skills) 和 [Hyper3D 的官方开发工具](https://github.com/DeemosTech/rodin3d-skills) 等证据。JPEG 头像以原尺寸解码为 PNG，台账同时保留原始摘要。不能把同名个人账号的头像视作组织图标。
- 对照正式更名与产品归属声明。例如 [Entrust 对 Onfido 的更名说明](https://www.entrust.com/company/onfido-is-now-entrust) 与 Entrust 身份验证文档相互印证。[Nuqta](https://nuqtai.com/en/about) 将 Mibyan 列为自己的产品，Mibyan 文档站直接提供该标志。
- Uberduck 图标响应中，完整 SVG 结束之后多了一行非图像文本。重新获取后核对原始 SHA-256，再只提取完整 SVG 根元素并验证 XML、外部引用、主动内容和实际解码情况。图形节点保持不变。若文件本身残缺或包含危险内容则拒绝。

### 无法安全采用的常见情形

- Maxlayer 的 TLS 握手仍失败，reAPI 入口返回 403。记录为本次无法读取，等官网恢复或厂商提供新的公开来源再查。
- FastInfra 的结构化数据标注为 Logo 的文件实际是宣传海报，闪电图形也用于多个装饰位置。JZSTOKEN 页头是通用 CPU 图形。站点元数据和样式类名不能单独证明是品牌专用图。
- ChainMind 的原图约 2 MB，无损压缩后仍超过网关 512 KiB 上限。后续优先找官方发布的小尺寸版本。
- 移动应用商店条目可以用于确认产品名、开发商与官网。按 [Apple Search API 使用条件](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/index.html) 区分应用推广素材和可用于网关标识的来源。本轮没有将商店图片复制进目录。
