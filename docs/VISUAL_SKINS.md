# 墨页视觉皮肤实屏评审

20 款内置皮肤共用一个连续的工作区画面。工具栏和文件树、页边、纸面分别调整纸色色罩。标题放在侧栏底部「皮肤馆」的线稿旁。编辑器滚动时，图像保持原位。

[20 款彩色实屏](screenshots/scene-color.jpg) · [灰度辨识对照](screenshots/scene-gray.jpg) · [孤独摇滚 3840 × 2160 实屏](screenshots/scene-bocchi-4k.jpg) · [窄屏正文](screenshots/scene-mobile.png)

## 逐款实屏

每个链接都打开同一篇测试手记的 1440 × 900 浏览器截图。灰度对照另行隐藏题签并打乱顺序。下表记录本次画面观察。上一版逐项评分保存在 [1.5.0 评审记录](https://github.com/bear0range/mdReader/blob/v1.5.0/docs/VISUAL_SKINS.md)。新版尚未进行独立用户盲评。

| 皮肤 | 实屏观察 |
|---|---|
| [墨页经典](../public/skins/previews/moye-classic.jpg) | 山脊横贯纸面，左侧落日与右侧松枝属于同一张长卷。 |
| [橡木阅览室](../public/skins/previews/reading-room.jpg) | 拱窗和灯罩在左侧，书架背后的几何分格贯穿目录。 |
| [朱砂铅印](../public/skins/previews/letterpress.jpg) | 大型铅字的棱角与正文双线标题形成对照。 |
| [磷光终端](../public/skins/previews/green-terminal.jpg) | 显示器和键盘的剪影在灰度下仍清晰；机壳页边较硬。 |
| [黑键夜曲](../public/skins/previews/piano-noir.jpg) | 键盘沿纸面底部向远处收束，乐谱标题呼应琴盖曲线。 |
| [孤独摇滚 · 地下舞台](../public/skins/previews/bocchi-live.jpg) | 人物面部落在正文中央，琴颈延伸到大纲；题签用吉他线稿。移动光标有振弦效果。 |
| [EVA · 第三新东京市](../public/skins/previews/eva-twilight.jpg) | 大块装甲构成斜向轮廓，窄警戒边保留工业感。 |
| [Chiikawa · 草地野餐](../public/skins/previews/chiikawa-picnic.jpg) | 野餐人物和杯子的轮廓简洁；浅色画面中细小植物较淡。 |
| [星夜邮局](../public/skins/previews/star-post.jpg) | 右侧人物和邮筒呼应航空信封纸边，灰度下纸边仍清楚。 |
| [夏日汽水](../public/skins/previews/melon-soda.jpg) | 玻璃杯和弯木椅穿过页边，杯壁高光较细。 |
| [原神 · 风起蒙德](../public/skins/previews/genshin-windrise.jpg) | 风车与城墙塔楼延伸到工具区，左下藏书票的风车缓慢旋转。 |
| [崩坏：星穹铁道 · 星穹列车](../public/skins/previews/astral-express.jpg) | 车身沿对角线进入阅读区，弧形铁轨与星球轮廓可辨。 |
| [崩坏3 · 女武神](../public/skins/previews/honkai-valkyrie.jpg) | 装甲和翼片密集，引用和表格用纸色保持文字边界。 |
| [星之卡比 · 梦之泉](../public/skins/previews/kirby-dreamland.jpg) | 星星与圆形人物占据上半页，圆肩纸边呼应角色轮廓。 |
| [像素南瓜田](../public/skins/previews/pumpkin-farm.jpg) | 像素农舍、树冠和方形刻线保留阶梯边缘。 |
| [托斯卡纳的黄昏](../public/skins/previews/tuscan-evening.jpg) | 柏树与地平线连续穿过页面，田野保留较多亮部。 |
| [漓江烟岚](../public/skins/previews/misty-li-river.jpg) | 中央山体与下方舟影保留浓淡差，在手机裁切中画面集中于山体。 |
| [雨落杉林](../public/skins/previews/cedar-rain.jpg) | 垂直林木提供纵深，雨线在固定底图上运动。 |
| [极夜峡湾](../public/skins/previews/arctic-aurora.jpg) | 山峰与水面倒影形成上下呼应，偏右纸面让出左侧峡湾。 |
| [赤沙落日](../public/skins/previews/dune-sunset.jpg) | 过脊驼队横贯纸面，沙丘留白使段落边缘清楚。 |

## 素材与工程

- 从原始无损插画分图取景，用 OpenCV FSRCNN ×4 超分辨率及 Lanczos 重采样制作 3840 × 2160 本地 WebP。20 张共约 10.4 MiB。细节上限取决于原稿。小尺寸 JPEG 保留给图库封面与 v1 导出。自定义皮肤继续使用作者提供的图像。
- [场景绘制与点击反馈](../src/skins/Scene.tsx)在工作台根节点铺一层固定画面，编辑器不参与背景绘制。选择皮肤时预解码目标图。局部装帧、字号、线稿与动画由[场景注册表](../src/skins/scenes.ts)、[区域样式](../src/skins/scenes.css)和[逐款细节](../src/skins/scene-plates.css)管理。
- [环境动效](../src/skins/scene-motion.css)包含舞台灯束、林雨、灯光、极光和雾等局部轨道。八组装帧分别定义文件图标与工具图标的反馈。孤独摇滚的[吉他光标](../public/skins/cursors/guitar.svg)保留文本定位刻线，指针移动时琴弦振动，键入与中文上屏时在插入点显示短暂拨弦。指针、键入和点击均遵守动效开关。
- 截图与验收使用 Playwright Core 和 Chromium。测试文件为[场景浏览器回归](../tests/scenes-browser.mjs)。运行时无需加载图像模型或请求外部图片。

## 验收记录

- 20 张工作区图在浏览器解码均为 3840 × 2160。1440、800、390 像素宽度逐款检查纸面边界，手机与桌面布局无横向溢出。
- 300 段文稿跨皮肤切换，第一次测试的段落定位偏移 0.41 CSS 像素。源码定位偏移小于 3 像素。文稿字节与编辑器实例通过一致性检查。
- 在本机进行 90 帧连续滚动采样，帧间隔中位数 16.7 ms，P95 为 16.8 ms。12 次往返切换后监听器维持 397，DOM 节点增长 1。长时间运行与低配集显的表现仍待实测。
- 打包使用随程序发行的 WebP。已生成的高清图会占用解码内存，每张 RGBA 位图约 31.6 MiB。图库默认使用较轻的 JPEG 封面或实景缩略图。
