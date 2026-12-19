# 自定义目录清单

## 如何查自己的改动

- [按供应商查询](./customizations.csv)。按 `provider_id` 搜索，`local_only` 表示本地新增的供应商，`new_pairs` 表示这家供应商比上游多了多少条模型记录。
- [按字段查询](./custom-overrides.csv)。`supplemented_fields` 表示上游没有的字段，`different_fields` 表示与上游值不同的字段，`control_fields` 列出控制合并和禁用的标记。`source_path` 指向标准字段，`extension_path` 指向对应的应用扩展。多个字段以 `|` 分隔，按顶层字段比较。
- 这两张表记录迁移当时的差异。共享目录以 TOML 为准，模型在不同供应商下使用的 API ID 可能不同。新增条目包括转售和托管版本，不能用来推算独立基础模型数量。

## 统计口径

本清单比较迁移前本地 overlay、同次构建使用的 Models.dev 输入和 TOML 编译结果。供应商按 ID，模型按 (供应商 ID, 模型 ID) 比较；同名模型在不同供应商下分别计数。上游是该次输入快照，不代表实时 Models.dev。上游输入 models-dev.json 的 SHA-256 为 `2f5ebfa96065efd1e36b78abb96b9df86d488028d3f25c5256739c356ec4047d`，Git blob ID 为 `75c12a9d1e14209c55783bad1f4bea14c5b68d74`。逐供应商数据见 [customizations.csv](customizations.csv)。

| 层 | 供应商 | 模型条目 |
| --- | ---: | ---: |
| Models.dev 输入 | 332 | 10,431 |
| 本地定义及补丁 | 1,678 | 21,208 |
| 编译结果 | 1,722 | 31,499 |

本地供应商中 1,391 个不在上游，287 个与上游重合；上游另有 45 个未出现在本地定义中。重合包含禁用的 runinfra。编译结果相对上游增加 21,073 个模型对，减少 5 个模型对；供应商减少 1 个。不能把本地条目数直接加到上游数量上。

| 本地模型条目分类 | 数量 |
| --- | ---: |
| 上游无该模型对 | 21,073 |
| 上游已有且至少一个显式字段不同 | 127 |
| 上游已有且显式字段全部同值 | 4 |
| 显式禁用占位 | 4 |
| 仅更新已有模型但上游缺失 | 0 |

分类先处理禁用及仅更新标记，再逐字段比较本地显式值与上游原值；缺失字段不算差异。四个禁用占位位于 orcarouter，均不在本次上游输入中。本次减少的 5 条全部来自 [runinfra 的供应商禁用规则](../data/models/providers/runinfra/gateway.toml)，可在字段清单中筛选 `excluded_by_provider` 查看。编译时还会应用供应商禁用及合并规则，因此原始条目分类不等于发布变更数。

## 字段与扩展

本地字段出现次数包含完整本地模型和补丁，不能视为独有字段。以下为 131 个重合模型对的显式字段比较次数，同一模型可计入多个字段：

| 字段 | 不同或上游缺失 | 同值 |
| --- | ---: | ---: |
| name | 100 | 21 |
| limit | 46 | 5 |
| modalities | 45 | 48 |
| cost | 27 | 19 |
| free | 20 | 0 |
| free_conditions | 20 | 0 |
| status | 7 | 0 |
| type | 5 | 6 |
| tool_call | 0 | 19 |
| reasoning | 0 | 6 |

重合供应商的不同或上游缺失字段次数：icon 273、connections 118、api_key_url 115、search_names 59、doc 31、aliases 30、homepage 12、name 8、models_url 7、api 3、free 1。比较按整个字段值进行，连接和价格对象内部差异也计为一次。

本地有 663 个供应商定义 connections，包含 openai-compatible 673 条、anthropic 185 条、openai-responses 172 条、gemini 14 条、gemini-interactions 1 条。协议连接数量可以大于供应商数量。价格 cost 出现在 6,967 个本地模型条目中；free 1,204 个、free_conditions 1,128 个、free_until 2 个。供应商层有 109 个 free、30 个 aliases、62 个 search_names、600 个 icon。上述都是字段存在次数，上游也提供价格、能力和限制等字段。

代表：01-ai 的 yi-lightning 是本地新增模型；empiriolabs 有重合模型补丁；plamo 的模型包含免费期限字段；302ai 有别名；alibaba 包含模型免费条件。以对应供应商 TOML 和上游输入比较确认具体字段，不应把编译继承的字段都归为本地原创。

## MCP 与优惠

MCP 是独立目录，当前源文件含 269 条描述，269 条均有 com.scoheart/catalog 扩展；157 条有 remotes，67 条有 packages，123 条有 repository。各项可重合。标准描述与扩展分别保存，扩展用于客户端提示。模型免费条件与公开优惠记录用途不同；模型、MCP 和 Agent 的公开优惠分别有 681、5 和 79 条，独立维护在各自的 offers 目录，不计入上述模型数。

Gateway 原先独立维护的 604 家供应商副本已从自动加载路径移除。601 家与共享索引重合，其余三家为已下线或禁用的 hetzner-experiments、logfare、runinfra。该副本已另行备份。运维覆盖只能显式配置。

## 复核 CSV

CSV 包含本地与上游供应商 ID 的并集，按 ID 排序。provider_class 标记 local_only、overlap、disabled_provider、upstream_only；new_pairs、overlap_changed、overlap_same、disabled、existing_only_missing 互斥，合计为 local_models。upstream_models 与 compiled_models 分别来自输入和编译快照。对各列求和即可复核总数；字段比较以 JSON 值为准，对象键顺序忽略，数组顺序保留。

## 现在去哪里修改

| 你想改什么 | 对应文件 |
| --- | --- |
| OpenAI 的机构资料 | [labs/openai/lab.toml](../data/models/labs/openai/lab.toml) |
| GPT-4o 共有的能力、上下文、发行日期和评测 | [models/openai/gpt-4o.toml](../data/models/models/openai/gpt-4o.toml) |
| Constellation Gate 公开地址、名称、文档 | [provider.toml](../data/models/providers/constellation-gate/provider.toml) |
| 这家供应商的多协议路由和密钥申请页面 | [gateway.toml](../data/models/providers/constellation-gate/gateway.toml) |
| 同一个 GPT-4o 在这家供应商的输入、输出、缓存价格 | [models/openai/gpt-4o.toml](../data/models/providers/constellation-gate/models/openai/gpt-4o.toml) |
| PLaMo 的免费条件和截止时间 | [extensions/plamo-3.0-translate-trial.toml](../data/models/providers/plamo/extensions/plamo-3.0-translate-trial.toml) |

## 迁移验证

迁移前的基准是 AI Registry 提交 `b67d0bf021b4059a09aa098fef3b047d999fa1ee`。原始输入、标准目录和应用目录的统计对象不同。以下对照固定同一份上游输入，供复核迁移结果。

| 验证对象 | 结果 |
| --- | --- |
| 本地自定义资料 | 1,678 家供应商、21,208 条部署记录。展开后与未经规范化的原 JSON 逐字段深等，显式空值、零价、缺失字段和布尔值均保留 |
| 身份关联 | 1,971 条已核实的本地继承关系全部保留。733 条禁用或受已有记录规则约束的记录、18,504 条无精确映射的记录保持独立 |
| 固定上游输入后的应用结果 | 1,722 家供应商、31,499 条记录，全部 JSON 值一致。329 个价格对象的键顺序变化，校验值随之变化 |
| 标准目录 | 327 家供应商、10,407 条部署记录，全部通过官方 V1 校验。原上游的 4 家回环地址供应商共 19 条记录仅留在应用目录，另 5 条是主动禁用的 runinfra |
| 研发机构与基础模型 | 90 份机构资料，1,156 份 V2 基础模型定义，包含此前的 720 个基础模型 ID。734 份进入 V1 模型目录 |
| 关联完整性 | 应用分片的 11,225 条引用可在完整定义中查到，其中 144 条指向 V2 专有定义。V1 目录只发出能在同一版 V1 目录查到的引用 |
| 维护粒度 | 每家供应商有独立元数据和扩展，21,208 个部署文件，2,884 个模型扩展文件。供应商目录中的单个 TOML 最大 707 字节。原始源文件为 4,632,882 字节 |

本地新增的 1,391 家供应商均缺少发布到官方 V1 结构所需的公开环境变量名称或 SDK 声明。网关客户端仍能从应用目录读到它们。查缺项时先看 `dist/models/coverage.json` 的 `[供应商 ID].provider`，再看 `[供应商 ID].models[模型 ID]`。仅填写已核实的公开信息，禁止填写密钥值。

实际构建时以该次取得的上游数据为准。上游目录持续变化，应用目录的当前总数可能与这次固定输入的复核数字不同。完整结构与更新步骤见[模型目录设计](./models-dev.md)。

## 从固定输入到本地最终构建

本地最终构建另取了一份在线上游输入，SHA-256 为 `47a44efa9c33ff7aa17f713ebb75caba4a6ceb1d7f9469246632963390c0a1c0`。对新旧编译器分别传入这份输入，应用目录逐字段一致。与上表固定输入相比，上游少了 5 条记录，另有 114 条已有记录的值改变。请根据输入指纹区分统计批次。

| 同次构建的视图 | 供应商 | 部署条目 |
| --- | ---: | ---: |
| 在线 Models.dev 输入 | 332 | 10,426 |
| 标准 V1 目录 | 327 | 10,402 |
| 应用目录 | 1,722 | 31,494 |

应用分片有 11,224 条基础模型引用，其中包含 V2 专有模型。对应的完整定义见 [definitions.json](../dist/models/definitions.json)。本次构建的字段缺口见 [coverage.json](../dist/models/coverage.json)。

## 消费端核对

在固定输入上，AI Gateway 读取和归一化后的数据一致。Free 的 681 条真实活动匹配结果一致，另有 3,444 次按供应商查询结果一致。

Arca 的原配置在新旧目录上都因 6 条预设失效而停止。它们在 Arca 当时固定的 [历史目录](https://github.com/Scoheart/ai-registry/tree/4e57aab583f8a2f974ebfd7cac2f9b8c986c2642) 中存在。

| 供应商 | 预设 ID | 核实结果 |
| --- | --- | --- |
| hetzner-experiments | `Qwen/Qwen3.6-35B-A3B-FP8` | 目录维护时已移除该供应商 |
| logfare | `qwen-3.8-27b`、`gemma-4-31b-it`、`gemma-4-26b`、`economy/deepseek-v4.1-flash` | 目录维护时已移除该供应商 |
| thinkingmachines | `thinkingmachines/Inkling` | 上游刷新后该 ID 消失，没有足够证据将它映射到另一个 ID |

仅在临时测试副本中排除这六项后，Arca 生成的 811 组模型数据一致，866 份供应商模板仅输入校验值不同。经确认已从 Arca 内置配置移除这 6 条预设，并继续校验所有其余预设。真实 v2 索引同步和离线校验均已通过。
