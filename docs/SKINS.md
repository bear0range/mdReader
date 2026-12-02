# 制作、导入与分享墨页皮肤

在墨页设置中打开「皮肤」，选择内置皮肤或导入本机的 `*.moye-skin.json`。导入成功后立即应用。把导出的文件发给其他使用者，对方可以在同一入口导入。皮肤保存在当前 Windows 用户的墨页数据目录，与 Markdown 文稿分别存储。

## 从示例开始

内置场景按需解码 3840 × 2160 WebP，插画从编辑区两侧的页边延续至正文纸面。每个场景另有横向工具纹带、侧栏图案和文字插入光标。选择文稿中的位置即可看到插入光标，方向键可以移动它。皮肤馆封面及导出清单使用轻量 JPEG，含 `scene` 的自定义皮肤使用自己的 `art` 绘制纸面。场景题签显示在侧栏「皮肤馆」按钮的线稿旁。

1. 复制[可导入的示例文件](../public/skins/example.moye-skin.json)，或从皮肤设置中导出一套喜欢的皮肤。
2. 填写新的 `id`、名称与作者，编辑浅色和深色两套配色。推荐在两种外观中分别检查正文、链接、选中文本、代码块与工具栏。
3. 按需加入封面、按键反馈与页面细节。保存为 UTF-8 JSON，在皮肤设置中导入并试用。
4. 分发同一文件即可。内置封面在导出时会嵌入文件，内置皮肤的副本会获得新的 ID。

作者可用 [v1 JSON Schema](../public/skins/schema-v1.json) 校验字段和枚举。接口版本由整数 `schemaVersion: 1` 指示。v1 的扩展项均可省略，较早的 v1 皮肤仍可导入。

## 清单字段

| 字段 | 用途 |
| --- | --- |
| `id` | 1～64 字符，以小写英文字母开头。其余使用小写字母、数字，或段间单个连字符。例如 `my-river-studio`。 |
| `name`、`author` | 显示名称与作者，各为 1～80 个 Unicode 字符。去除首尾空白和控制字符。 |
| `category` | 选用「经典」「二次元」「游戏」「风景」或「自定义」。 |
| `colors.light`、`colors.dark` | 每种外观都须提供六个 `#RRGGBB` 色值，见下表。 |
| `font` | `sans` 无衬线、`serif` 衬线或 `mono` 等宽。 |
| `motion` | `none` 静止、`drift` 漂移、`twinkle` 星光、`rain` 雨线或 `pulse` 脉冲。 |
| `scene` | 可选视觉场景，取值见 v1 Schema 中的 20 个内置场景 ID。指定后使用该场景的构图、装饰、环境动作和转场。`art`、两套配色和工具细节仍取自当前清单。 |
| `art` | 可选静态 PNG、JPEG 或 WebP 封面，内嵌 `data:image/jpeg;base64,...` 等 data URL。每边最大 4096 像素，图像原始字节最多 1 MiB。 |
| `details` | 可选的按键与页面样式字典，支持的词条如下。 |

| 色值 | 主要用途 |
| --- | --- |
| `paper` | 正文纸面与内容区底色 |
| `side` | 导航与侧栏底色 |
| `ink` | 正文、标题 |
| `muted` | 次要文字、工具提示 |
| `accent` | 当前项、链接、交互重点 |
| `decoration` | 装饰、选定的工具或页面细节 |

皮肤设置的动效总开关和系统减少动态效果偏好优先。使用静态封面可以让图片在关闭动效时保持静止。

工作台文件栏下方的「皮肤馆」可直接切换。选择「浅色实景」可查看内置皮肤在同一篇示例文稿上的桌面截图，切换后可在当前文稿、窗口宽度和明暗外观下查看实际效果。自定义皮肤使用作者封面。专注模式会收起场景插画。

例如，可在清单中加入 `"scene": "reading-room"`，让自己的封面出现在书房拱窗内。支持场景的客户端导出时会保留这个字段。发送给早期 v1 客户端时可移除该可选字段。开发者可参考[构图、素材与验收记录](VISUAL_SKINS.md)。

### 按键、输入与页面细节

以下内容是一个清单的可选 `details` 字段。

```json
{
  "controls": {
    "shape": "soft",
    "press": "sink",
    "typing": "ink",
    "tools": {
      "bold": { "label": "浓墨", "tone": "ink" },
      "quote": { "label": "旁批", "tone": "decoration" }
    }
  },
  "page": {
    "heading": "rule",
    "quote": "bar",
    "texture": "ruled",
    "caret": "accent",
    "selection": "decoration"
  }
}
```

| 路径 | 可用值与行为 |
| --- | --- |
| `controls.shape` | 兼容旧皮肤的 `square`、`soft`、`pill` 值，导入和导出时保留。工作台与皮肤预览统一使用圆角控件。 |
| `controls.press` | `none`、`lift`、`sink`、`ring`、`spring`，定义控件按下反馈。 |
| `controls.typing` | `none`、`ink`、`spark`、`pixel`、`petal`，定义正文输入时光标附近的短暂反馈。 |
| `controls.tools` | 可针对 `bold`、`italic`、`quote`、`bullet`、`ordered`、`code`、`table`、`undo`、`redo` 指定主题词条。每项包含纯文本 `label`（1～16 个 Unicode 字符）和 `tone`（`accent`、`decoration` 或 `ink`）。 |
| `page.heading` | `plain`、`rule`、`underline`，标题样式。 |
| `page.quote` | `bar`、`frame`、`tint`，引用块样式。 |
| `page.texture` | `plain`、`grain`、`grid`、`ruled`，纸张纹理。 |
| `page.caret`、`page.selection` | 各取 `accent` 或 `decoration`，影响编辑光标和文字选区。 |

可仅提供所需字段。词条省略时使用标准工具名称；工具操作与快捷键由编辑器定义。

## 本机 API

请求发送到当前墨页本机服务的 `/api/skins`，写请求使用 `Content-Type: application/json`。每个成功请求均返回完整的 `{selected, motionEnabled, custom}`。其中 `custom` 按导入顺序包含完整自定义清单，内置清单随程序发行。

| 方法 | 请求体 | 结果 |
| --- | --- | --- |
| GET | 无 | 读取当前选择、动效总开关及自定义皮肤。 |
| POST | 完整 v1 清单 | 验证并导入，选中刚导入的皮肤。 |
| PATCH | `{"selected":"moye-classic"}` 或 `{"motionEnabled":false}` | 选择皮肤或设置动效总开关，两个字段可以同时传入。 |
| DELETE | `{"id":"my-river-studio"}` | 移除指定自定义皮肤。若正在使用，选择恢复为 `moye-classic`。 |

请求体至多 1.5 MiB。每个本机库最多容纳 64 套自定义皮肤，清单合计最多 16 MiB。重复 ID 或尝试删除内置皮肤返回 409，目标不存在返回 404，格式错误返回 400，体积或分辨率超限返回 413，封面文件类型不支持返回 415。失败请求保留原有皮肤和选择。

主工作台与资源管理器打开的独立文稿窗口共用用户数据目录中的 `skins-v1.sqlite`。选中项、动效开关与自定义清单通过本机 SQLite 事务保存。备份可逐个导出皮肤，或关闭墨页所有窗口后备份该数据库。
