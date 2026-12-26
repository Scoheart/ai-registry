# AI Registry 的模型数据设计

## 目标

Models.dev 定义模型和供应商的公共结构。AI Registry 维护部署差异和本项目的使用规则。两者用供应商 ID 和上游模型 ID 关联。一次构建读取一份上游输入，在内存中合并一次，再分别输出标准目录和应用目录。消费端无需在运行时拉取两份数据自行拼接。

```mermaid
flowchart TD
    A["Models.dev api.json?type=all"] --> B["V1 Provider 校验"]
    L["labs/ 和 models/"] --> M["V2 机构与基础模型校验"]
    M --> D["definitions.json"]
    M --> H["部署继承与覆盖"]
    P["provider.toml 和 models/*.toml"] --> H
    B --> C["统一合并"]
    H --> C
    G["gateway.toml 和 extensions/*.toml"] --> C
    C --> V["V1 标准校验"]
    V --> S["api.json · models.json · catalog.json"]
    V --> R["coverage.json 缺项说明"]
    C --> F["应用字段与公开地址校验"]
    F --> O["index.json · providers/ · packs/"]
```

## 为什么区分两种输出

[Models.dev 的维护规则](https://github.com/anomalyco/models.dev/blob/588754e5a596021523456e4e15a590cd2ab90952/AGENTS.md) 区分了 V2 源文件和面向现有客户端的 V1 输出。例如 V2 能表达 MIME 类型、服务分级和缓存策略，V1 只接受特定的模态值和价格结构。V1 还要求供应商声明 SDK、文档和环境变量名称，要求模型具有描述、发布日期、工具和推理能力等信息。

本地已核实的部署有时只知道名称、接口或价格。虚构缺失字段会让消费者选错 SDK、误判能力或用错价格。应用可以继续使用已核实的部分，标准目录仅包含符合上游契约的条目。补齐缺项并重新构建后，合格条目自动进入标准目录。

| 需要的数据 | 读取位置 | 使用约束 |
| --- | --- | --- |
| Models.dev V1 供应商映射 | [api.json](../dist/models/api.json) | 每个供应商和部署都通过上游严格校验，ID 与键相等 |
| V1 基础模型 | [models.json](../dist/models/models.json) | 包含产品家族、日期、权重、评测等已公开资料，排除 V2 专有条目 |
| 供应商和对应基础模型 | [catalog.json](../dist/models/catalog.json) | 两个字段分别与同次构建的 api.json、models.json 深等 |
| 全量研发机构和基础模型 | [definitions.json](../dist/models/definitions.json) | Registry 自有文件，内部记录使用官方 LabMetadataV2 和 LabModelV2，剔除任意 metadata 扩展包 |
| 应用目录 | [index.json](../dist/models/index.json)、`providers/<id>.json`、`packs/<pack>.jsonl` | 使用版本 3 索引解析别名并校验分片。索引和分片提供相同的免费标记与模型统计，详见[统计规则](../README.md#free-model-flags)。分片含可解析的基础模型 ID。16 个 pack 按 ID 的 SHA-256 首位分组，按 ASCII ID 顺序拼接原始分片字节 |
| 标准视图缺项 | [coverage.json](../dist/models/coverage.json) | 按供应商和模型列出缺失或不合规字段。禁用项在合并时移除，查看[控制规则清单](./custom-overrides.csv) |

各快照与校验文件应固定在同一 Git 提交读取。V1 的 `canonical_model_id` 查询 `models.json`。应用分片的同名字段查询 `definitions.json` 的 `models`，可解析 V2 专有模型。索引和机构查询文件是本项目的静态接口，未实现 Models.dev 实验版 HTTP 服务。

## 如何维护一条记录

以 Constellation Gate 的 GPT-4o 为例。

1. [研发机构](../data/models/labs/openai/lab.toml) 维护 OpenAI 的名称和说明。上游只对部分机构提供元数据，不从供应商名称推断机构。
2. [基础模型](../data/models/models/openai/gpt-4o.toml) 保存 GPT-4o 的公共事实。模型卡和评测与基础模型关联。
3. [供应商](../data/models/providers/constellation-gate/provider.toml) 填写公开文档和 API 地址。这里允许对已有供应商只写变更字段。
4. [部署](../data/models/providers/constellation-gate/models/openai/gpt-4o.toml) 通过 `base_model` 指向已核实的身份，并独立记录该供应商的价格。表递归合并，数组和标量整体替换。`base_model_omit` 控制要排除的继承字段。
5. [网关配置](../data/models/providers/constellation-gate/gateway.toml) 声明协议、认证要求、路由顺序和价格适用范围。有免费资格时，按模型相同相对路径写入 `extensions/`，可参考 [PLaMo](../data/models/providers/plamo/extensions/plamo-3.0-translate-trial.toml)。

模型源文件的 ID 由路径决定。托管模型路径由 `modelFile()` 可逆编码，保留上游大小写和特殊字符。基础模型沿用上游原路径。审核排除项使用 `_disabled`；仅对仍在上游存在的记录生效时使用 `_existing_only`。扩展使用独立的 `version = 1`。扩展文件不能重新定义同一部署已写明的字段。公共图标保留集中目录以复用共享文件，MCP 和各类优惠独立发布。

## 更新和验收

- 供应商列表从 [Models.dev](https://models.dev/api.json?type=all) 取得。校验先于写入。上游结构变化时构建失败，先核对字段变化与来源。标准层只发布环境变量名，应用层不发布环境变量。请求体、请求头、私有地址和密钥不作为公共元数据发布。
- [固定版本](../src/models-dev/README.md) 维护官方的 Schema、V2 转换函数和许可。更新时从同一审核过的提交同步 `labs/*/lab.toml`、`models/**/*.toml` 与对应校验规则。查看 Git 差异，检查受影响的继承关系。避免用上游目录覆盖本项目的 `providers/`。日常构建只刷新供应商映射，不会自动修改版本固定的 TOML 文件。
- 自动化提交继续使用 `npm run catalog:submit -- --verify-evidence` 的 JSON 标准输入。命令按字段计算修改，保留 V2 专有信息，验证写回结果及模型关联，再提交受影响文件。发生并发修改或注释归属不明时停止，需审核源文件。外部直接写文件的任务应使用新目录，避免重新生成整份源 JSON。
- 对照测试应固定同一份上游 JSON，分别运行 `npm run build -- --source <file> --output-dir <isolated-directory>`。完整工作区使用 `npm ci --ignore-scripts`、`npm run lint`、`npm run build`、`npm test`。回归检查覆盖 V1 完整结构、扩展隔离、缺项说明、模型 ID、分片、校验和以及自动提交的重复执行。

迁移前后完整数据的对照结果见[自定义目录清单](./customizations.md)。

## 应用索引的消费约定

- Gateway 按 `pack` 读取目录，每次最多并发读取 4 组。每个包依供应商 ID 顺序拼接原始单行分片。校验长度和 SHA-256 时计入每行末尾的换行符。Gateway 重刷时复用未更改的分组，校验失败时保留上一份通过校验的目录。
- 版本 3 在索引项和供应商对象中同时记录 `has_free_models`、`free_model_count` 和 `all_models_free`。只统计合并后明确标记 `free = true` 的模型部署，空目录的 `all_models_free` 为 false。供应商层不再接受或输出 `free`。仅当有免费模型且每个免费模型都有截止时间时，才汇总最晚的 `free_until`。调用前仍须核实具体模型的状态、截止时间和使用条件。
- 严格校验版本 2 字段的客户端（包括旧版 Arca、Free）无法读取版本 3。切换共享地址前，先让这些客户端兼容新格式，或将其索引、分片和包固定在同一份已验证的版本 2 快照。
- 跨供应商展示按核实过的 `canonical_model_id` 归组。部署 ID、价格、免费条件和路由按供应商独立保留。未关联的部署用供应商 ID 和原始部署 ID 区分。
- 切换版本时先发布 Registry，确认同一提交下的索引、分片、批量包与校验文件均可读，再发布三个应用。受影响的外部脚本也需要使用新索引。应用目录与官方 V1 视图各有用途，不能互为故障回退。
