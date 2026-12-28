# 编辑器发布设置

本文只记录 FairyGUI 编辑器侧真实存在的发布属性与设置文件结构，作为发布相关功能开发时的依据。本文只按编辑器真实属性组织内容。

## 项目设置 sidecar

工程设置目录支持以下五个 JSON 文件：

| 文件 | 正式设置字段 |
|---|---|
| `Publish.json` | `publish` |
| `Common.json` | `common` |
| `Adaptation.json` | `adaptation` |
| `CustomProperties.json` | `customProperties`，保存 JSON 对象 |
| `i18n.json` | `i18n`，其中 `langFiles` 保存语言文件的 `name` 与 `path` |

五类设置在工程读写与 UAM 往返中保持完整的嵌套 JSON 数据，编辑器序列化的派生访问器除外：`Publish.json`、`Common.json`、`Adaptation.json` 中的 `fileName` 只重复 sidecar 名称，`Publish.json` 中的 `include2x`、`include3x`、`include4x` 对应 `includeHighResolution` 的位。读取时它们不进入设置快照，写回时也不写出；高分辨率开关只由 `includeHighResolution` 保存。`Publish.json` 顶层的 `jpegQuality`、`compressPNG` 与 `Common.json` 的 `fontAdjustment` 是正式设置字段。`CustomProperties.json` 与 `i18n.json` 是可选文件；源工程不存在对应设置时，规范化和写回不会自行创建它们。`updateProjectSettings` 以完整设置快照更新工程设置，相同快照以 `project_settings_unchanged` 拒绝；从快照删除可选字段时，写回会删除已有 sidecar，并要求文件系统提供 `unlink()`。

## 设置文件与层级

编辑器发布设置至少分为两层：

| 层级 | 编辑器对象 | 作用 |
|---|---|---|
| 全局发布设置 | `GlobalPublishSettings` | 记录项目级默认发布参数，序列化到 `settings/Publish.json` |
| 包级发布设置 | `PublishSettings` | 记录单个包的发布参数、图集列表和排除列表 |

## `settings/Publish.json` 真实属性

### 顶层属性

以下是 `settings/Publish.json` 中可见的真实顶层属性：

| 属性 | 含义 |
|---|---|
| `path` | 发布输出目录 |
| `branchPath` | 分支发布路径 |
| `fileExtension` | 发布文件扩展名 |
| `packageCount` | 默认包数量 |
| `compressDesc` | 是否压缩描述数据 |
| `binaryFormat` | 是否使用二进制发布格式 |
| `jpegQuality` | JPEG 质量 |
| `compressPNG` | 是否压缩 PNG |
| `includeHighResolution` | 高分辨率资源包含位掩码 |
| `branchProcessing` | 分支处理模式 |
| `seperatedAtlasForBranch` | 保留分支发布时是否为分支单独输出图集 |
| `codeGeneration` | 代码生成设置子对象 |
| `atlasSetting` | 全局图集设置子对象 |

说明：编辑器内存对象 `GlobalPublishSettings` 另提供展开访问器（`allowGenCode`、`codePath`、`classNamePrefix`、`memberNamePrefix`、`packageName`、`ignoreNoname`、`getMemberByName`、`codeType` 与 `atlasMaxSize`、`atlasPaging`、`atlasSizeOption`、`atlasForceSquare`、`atlasAllowRotation`、`atlasTrimImage`），它们在 `Publish.json` 中分别序列化在 `codeGeneration` 与 `atlasSetting` 子对象内。

### `codeGeneration`

`Publish.json` 中的代码生成子对象包含以下真实属性：

| 属性 | 含义 |
|---|---|
| `allowGenCode` | 是否允许生成代码 |
| `codePath` | 代码输出路径 |
| `classNamePrefix` | 类名前缀 |
| `memberNamePrefix` | 成员名前缀 |
| `packageName` | 目标包名 / 命名空间 |
| `ignoreNoname` | 是否忽略无名对象 |
| `getMemberByName` | 是否生成按名称获取成员逻辑 |
| `codeType` | 代码类型 |

### `atlasSetting`

`Publish.json` 中的图集子对象包含以下真实属性：

| 属性 | 含义 |
|---|---|
| `maxSize` | 图集最大尺寸 |
| `paging` | 是否允许多页图集 |
| `sizeOption` | 图集尺寸策略 |
| `forceSquare` | 是否强制方图 |
| `allowRotation` | 是否允许旋转 |
| `trimImage` | 是否裁边 |

说明：
- `extractAlpha` 不属于全局 `Publish.json` 的真实属性；它在包级图集设置里出现。
- OpenFairyGUI 的程序化 `resolvePublishOptions` 除消费上述真实 `atlasSetting` 字段外，也允许调用方或配置对象传入 `fast`、`padding` 等可选图集参数覆盖。

### SVG 图像发布

当 `package.xml` 的 `image` 资源指向 `.svg`，并声明了正的 `width` 和 `height` 时，发布会先按这两个声明尺寸栅格化，再执行可选裁边和图集合成。发布物只包含 PNG 图集；sprite 的原始尺寸保持为工程声明值。

浏览器发布会在栅格化前执行与 UAM source validation 共用的结构化 XML 校验，并拒绝脚本、事件属性、外部资源引用、DTD/实体、样式、非标准命名空间或带前缀元素，以及超出尺寸或复杂度上限的 SVG。`createImageBitmap` 无法解码已验证 SVG 时，会使用 `HTMLImageElement` 与 Blob URL 回退；Blob URL 在成功和失败路径都会释放。宿主同时缺少可用 DOM 图像解码能力时，发布失败且不写出产物。

## 包级发布设置真实属性

`PublishSettings` 代表单个包的发布设置，真实属性如下：

| 属性 | 含义 |
|---|---|
| `path` | 包级发布路径 |
| `fileName` | 发布文件名 |
| `branchPath` | 包级分支路径 |
| `packageCount` | 包级输出数量 |
| `genCode` | 是否为该包生成代码 |
| `codePath` | 该包代码输出路径 |
| `useGlobalAtlasSettings` | 是否使用全局图集设置 |
| `atlasList` | 包级图集设置列表 |
| `excludedList` | 发布排除列表 |

说明：
- `PublishSettings` 不是 `settings/Publish.json` 的顶层结构，而是单个包发布配置对象。
- 包级设置里可以单独定义图集列表，也可以指定使用全局图集设置。
- 工程 `package.xml` 中的 `publish` 节点正式支持 `name`、`path`、`branchPath`、`packageCount`、`genCode`、`codePath`、`maxAtlasSize`、`sizeOption`、`square`、`rotation`、`multiPage`、`extractAlpha`、`maxAtlasIndex`、`excluded`，以及稀疏的包级图集子节点 `<atlas name="Default" index="0" compression="true"/>`。缺少 `maxAtlasSize` 表示使用全局图集设置；`maxAtlasIndex` 默认是 `10`，图集子节点只记录实际命名或启用压缩的槽位。
- 工程 `package.xml` 的 `packageDescription` 根节点正式支持 `compressPNG`、`jpegQuality` 与派生的 `hasFavorites`；未设置的图片压缩选项保持省略，`hasFavorites` 仅在包内存在收藏资源或资源文件夹时写为 `true`。UAM 同时承载根节点压缩值与完整包级 publish 快照，lift/materialize 不会丢失这些字段。
- `<publish><atlas>` 是工程源配置，与发布/二进制读取后 `Package.listAtlases()` 中的生成 atlas 分离；ProjectWriter 只从源配置写回 `<publish><atlas>`，不会把生成 atlas 反写到 `package.xml`。

`updatePackageSettings` 使用包含 `compressPNG`、`jpegQuality` 和完整 `publish` 的单包快照，删除字段通过提交新的完整快照表达；相同快照以 `package_settings_unchanged` 拒绝。出于 UAM 事务安全边界，包名和输出路径必须是安全的相对路径（拒绝含 `..` 的路径逃逸，尽管原始编辑器 `package.xml` 可读取 `../` 相对路径），JPEG 质量范围是 1–100，包级 atlas 最大尺寸范围是 1–16384，`maxAtlasIndex` 范围是 0–255；稀疏 atlas 索引必须唯一且不超过该上限。`excludedResourceIds` 保存 CSV-safe 的资源 ID，可以保留当前工程中不存在的 ID，读取与写回不会把它误判为悬空引用。

发布时，显式调用参数优先于包级 atlas 设置，包级设置在 `useGlobal=false` 时优先于全局发布设置；`extractAlpha` 与 `maxAtlasIndex` 始终读取包级正式值。包级设置控制最大尺寸、`pot / npot / mof`、正方形、旋转和分页，Layabox 与 ThreeJS 目标强制禁用旋转。CocosCreator / Cocos2dx / Egret 目标在旋转图集时采用编辑器 `rotationDir = 1`（像素顺时针旋转 `+90°`，Block 2 sprite 记录旋转前宽高）；Unity 与其他目标采用 `rotationDir = 0`（像素逆时针旋转 `-90°`，Block 2 sprite 记录交换后的图集宽高）。资源未显式指定 `atlas`（或为 `default`）时，装箱会沿父文件夹继承最近的 `folder@atlas`；启用 `duplicatePadding` 的图像会在图集四周复制 1px 边缘像素；启用 `disableTrim` 的图像在 `trimImage=true` 时仍跳过透明裁边、保留原始尺寸；固定页图集遵循 `multiPage` 分页并在 `seperatedAtlasForBranch=false` 时与主干共享页；独立图集（`alone` / `alone_npot` / `alone_mof`）使用 `atlas_<itemId>` ID 并确保输出栅格扩展名。`excludedResourceIds` 从发布闭包移除对应资源；发布闭包仅从 `exported="true"` 入口做可达性遍历。Unity 与 Cocos2dx 的 `extractAlpha` 输出无 alpha 的主图集与 `!a.png` alpha 图集。`package.xml` 写回时省略默认的 `atlas="default"` 与 `qualityOption="default"`。

## 组件 XML 的列表清理与属性覆盖

组件根扩展、ComboBox 组件实例和 List/Tree 显示节点使用正式的 `autoClearItems` 布尔属性；缺省值为 `false`，仅在启用时写出。组件实例与静态列表项的有序 `<property target="..." propertyId="..." value="..."/>` 子节点由 UAM 正式属性承载，读取、物化、保存和重新加载均保持原顺序与原始字符串值，包括前后空白、纯空白和空字符串。`target` 必须非空，`propertyId` 必须是非负安全整数，`value` 必须存在；无效输入在物化或写回前拒绝。

发布投影会执行清理语义：Loader / Loader3D 的 `clearOnPublish` 清空 URL，文本的 `autoClearText` 清空内容，List / Tree 的 `autoClearItems` 和 ComboBox 实例的 `instanceAutoClearItems` 清空静态项；资源闭包按清理后的值收集引用，工程源模型保持不变。

组件根的 `designImage`、`designImageForTest`、`pageController`、`showSound` 和 `hideSound` 作为正式 authoring 属性读写；`designImageAlpha` 缺省为 `50`。设计图必须引用 image 资源，出场/退场音效必须引用 sound 资源，`pageController` 必须指向本组件控制器。Label、ComboBox 和 ProgressBar 组件实例的音效覆盖使用 `sound` 与百分比 `volume`，ComboBox 另以 `titleColor` 和 `direction`（`auto` / `up` / `down`）保存标题颜色与弹出方向。

组件根的自定义扩展 ID 使用编辑器协议拼写 `customExtention`；Controller page 的备注使用 `<remark page="索引" value="..."/>` 子节点；Loader 的错误占位开关使用 `errorSign`。三者均由正式属性模型、UAM 与工程 XML 读写承载，Controller page 备注不进入运行时二进制。

List/Tree 的 `autoItemSize` 缺省值随布局变化：single column/row 为 `true`，flow/pagination 为 `false`；只有与布局缺省值不同时才写出。Button 根扩展使用 `none / dark / scale` 字符串枚举保存 `downEffect`。Transition 使用 `frameRate` 保存非 24 的帧率。

## 组件 XML 的整数几何字段

FairyGUI 工程 XML 中由桌面编辑器按有符号 32 位整数读取的几何值，写出时统一向零截断。非有限值或截断后超出 `-2147483648` 至 `2147483647` 的值会拒绝写出。

整数几何字段包括：

- 显示节点的 `xy`、`size`、`restrictSize`。
- 组件根的 `size`、`restrictSize`、`margin`、`scrollBarMargin`、`clipSoftness` 与 `designImageOffsetX/Y`。
- List/Tree 的 `margin`、`scrollBarMargin` 与 `clipSoftness`。
- `gearXY` 的 x/y，以及 `gearSize` 的 width/height。

`pivot`、`scale`、`skew`、`gearXY` 的百分比和 `gearSize` 的缩放值继续保留小数。

组件根及支持 pivot 的显示标签在 `anchor="true"` 时保留 `pivot="0,0"`，零坐标不取消锚点语义。`.fairy` 的工程类型完整支持全部 18 种正式类型（`Unity`、`Flash`、`Starling`、`CocosCreator`、`Layabox`、`Egret`、`Haxe`、`Pixi`/`PIXI`、`LibGDX`、`Unreal`、`CryEngine`/`Cry`、`MonoGame`、`Vision`、`Cocos2dx`、`Corona`、`ThreeJS`、`CreateJS`、`DOM`）；未知非空类型在读取和写入时均拒绝。新建 `Document` 的 `.fairy` 默认 `version` 为 `"3.0"`。

UAM 的 XY Gear 状态与默认值使用 `x/y` 和可选的 `px/py`；启用 `positionsInPercent` 时，显式状态值必须提供成对的有限 `px/py`，比例 `0.5` 表示 50%。默认值 `null` 表示未提供默认覆盖，保存时保持省略。每个显示节点的同一种 Gear 只允许绑定一次；需要更换控制器时移除后重新添加，Display 和 Display2 可共存。

Size、Look、Color、Animation 与 FontSize Gear 同样以 `defaultValue: null` 表示未提供默认覆盖，不以固定状态替代。XML 的 `delay` 保留为 `tweenDelay`；关闭补间也保留非默认的 ease、duration 和 delay。组件实例的 `controller` 属性通过正式 UAM `controllerOverrides` 保留，含其控制器及页面选择。

Text/Icon Gear 按页保留未覆盖值、空字符串和普通 `-` 文本，默认值也区分未覆盖与显式清空。工程 XML 的 `values` 以 `|` 分隔页面；每页文本含 `|` 尚无已验证的官方无损表示，ProjectWriter 在任何写入前拒绝该类输出。默认值中的 `|` 不受此分隔限制；UAM、Document 与二进制保留完整字符串。

发布资源闭包包含组件根的 `showSound` / `hideSound`：同包未导出音效会随引用组件发布，跨包音效形成包依赖。

组件实例的 `fileName` 是随工程往返保留的编辑器文件提示，目标引用仍由 `src` 和可选的 `pkg` 标识。未提供提示时保持省略。

组件实例的 `pageController` 引用父组件中驱动该实例分页滚动的控制器，工程往返保持该名称；未配置时省略。UAM 校验拒绝非字符串值和不存在的父控制器。按钮、标签、下拉框、进度条、滑块和滚动条等组件派生实例也保留该字段，支持二进制解码后的 UAM 往返及工程写回。

`gearColor` 的状态及默认值在未配置描边颜色时写为单个颜色；显式空的第二字段同样规范化为单个颜色。已配置的描边颜色和 `-` 未覆盖状态保持原有含义。

`gearAni` 写回时省略末尾为空的动画名和皮肤名，但保留帧、播放状态及非末尾空字段。`gearSize` 缺省的 scaleX/scaleY 均按 1 处理；写出需要显式缩放字段时补齐，不需要时省略单位缩放。以上规则同时适用于状态和默认值，使原始工程与 UAM 往返的写出一致；`-` 未覆盖状态和缺省默认值保持不变。

## 工程资源树元数据

工程源数据位于 `.fairy`、`settings/`、`assets/` 与 `assets_<branch>/`。工程保存保留根目录下无关文件和目录（包括 `.git`、`Library`）；这些内容不参与工程资源树的符号链接检查。工程资源和设置内的符号链接仍拒绝读取与保存。

`package.xml` 与 `package_branch.xml` 的 component/asset 资源节点使用 `exported="true"` 与 `favorite="true"` 记录导出和收藏状态；未导出、未收藏时省略对应属性。SWF 使用正式的 `SwfResource` 模型读写 `<swf>` 节点，并通过 UAM `swf` 资源保留源文件、导出状态与收藏状态。UAM 通过 `resource.exported`、`resource.favorite` 承载这些字段，公开事务分别使用幂等的 `setResourceExported`、`setResourceFavorite` 设置目标布尔值。

每个 package 通过正式的 `branchNames` 顺序记录自身出现的资源分支；OpenFairyGUI 以 `package.xml` 根节点的同名 JSON 数组属性（OpenFairyGUI 扩展持久化属性，非 FairyGUI 原生编辑器生成字段）持久化该包级分支顺序。工程读取时使用该顺序建立映射；二进制发布时同一顺序定义该 package 的 `branchItemIds` 槽位，不能按工程根分支顺序重新推导。未显式设置包内表的 Document 调用会从实际分支资源按工程分支顺序推导后再发布。

公开事务 `addBranch`、`renameBranch`、`removeBranch` 维护按名称排序的工程分支注册表。重命名会原子更新资源、资源文件夹和包内分支表，但保持每个包已有槽位位置不变；删除只允许空且没有变体 ID 映射的分支。分支名必须是安全、非保留的单个路径段。编辑器当前激活分支属于本地界面状态，不在这些工程事务中修改。

ProjectWriter 会为每个工程分支保留 `assets_<branch>/`，并为包内空分支槽位写出空的 `package_branch.xml`，因此空分支和包内分支子集都能在 ProjectReader reload 后恢复。重命名或删除成功保存后，仅以非递归目录删除清理已移除的受控分支目录。

旧文件与目录清理使用存储适配器提供的现有路径身份；大小写别名解析到当前输出时不删除，大小写敏感存储仍区分不同文件。包和分支的全部图片排序提示在首次文件写入前验证，缺失、跨包、跨分支或循环锚点均拒绝写入。

资源文件夹由 `package.folders` 正式承载 `branch / path / favorite / atlas`。文件夹路径使用以 `/` 开头和结尾的规范形式，根目录是隐式节点；实际 `assets[/_<branch>]/<包名>/` 目录是存在性的事实来源，`<folder>` 节点只写入需要持久化的收藏或图集元数据。`setResourceFolderFavorite` 可更新既有主分支或资源分支文件夹的收藏状态，且单个操作只修改 selector 指定的文件夹；需要匹配编辑器的后代收藏行为时，调用方应在同一事务中显式提交后代文件夹与资源收藏操作。公开事务 `addResourceFolder`、`renameResourceFolder`、`moveResourceFolder`、`removeResourceFolder` 只操作空文件夹；父目录必须存在，根目录、路径冲突和非空操作会在提交前拒绝。浏览器存储适配器须提供非递归 `rmdir`，保存成功后才清理被移除的空目录。

`setResourceFolderAtlas` 以规范 `branch + path` selector 更新既有文件夹的 source Atlas 槽位。空字符串清除覆盖；非空值必须是 `"alone"`、`"alone_npot"`、`"alone_mof"`，或 `0..maxAtlasIndex` 范围内且没有前导零的十进制字符串，Atlas 名称不作为引用值。`addResourceFolder.atlas` 使用相同校验，未显式配置 package publish 时上限默认为 `10`。同一事务需要扩大上限时，必须先提交 `updatePackageSettings`，再提交文件夹 Atlas 操作；相同赋值以 `resource_folder_atlas_unchanged` 拒绝。

主 `package.xml` 的 `packageDescription@hasFavorites` 由包内资源与资源文件夹的收藏状态派生，不作为独立可编辑状态。收藏状态只影响编辑器工程数据，不进入运行时二进制发布协议。

## 工程图片资源属性

`package.xml` 与 `package_branch.xml` 的 `image` 资源属性由 UAM `resource.image` 完整快照承载，包括纹理集模式、质量选项与自定义质量、平滑、边缘复制、禁用裁边（`disableTrim`）、缩放模式、九宫格和 tile-grid 位掩码。公开事务 `setImageResourceProps` 只替换这份正式属性快照，不修改图片 source bytes；非图片 selector、不完整快照、非法缩放模式、九宫格或位掩码会在写回前被拒绝。

图片 source bytes 通过 `replaceResourceBytes` 更新时，当前只支持 PNG 与常见 8-bit Huffman JPEG；需要执行 PNG ↔ JPEG 格式迁移时，可同时传入可选 `fileName` 原子更新主文件名并按目标扩展名校验字节，旧路径会纳入保存清理列表。preflight 会检查 PNG 的 chunk CRC、zlib/scanline 边界和容器顺序；JPEG 除检查 quantization/Huffman table、frame/scan 顺序及编码约束外，还会完成像素解码。两者都会核对实际格式与操作时、最终文件扩展名；畸形或不匹配返回 `invalid_resource_bytes`，SVG、WebP、GIF、PSD、TGA 等未支持格式返回 `unsupported_resource_mutation`。浏览器 backend 通过 `applyUamTransactionAsync` 在包内 Web Worker 中执行相同的严格校验，browser 环境误用同步入口会直接拒绝而不会在主线程扫描或解码。消费端 bundler 必须把公开入口 `@openfairygui/core/image-validation-worker` 再打成与主 bundle 相邻的 self-contained ESM `image-validation-worker.js`；仅重打主入口或只复制 worker 文件不会带上其解码 chunk。Worker 无响应会在 10 秒后终止。浏览器 source 上限为 8 MiB，decoded raster 上限为 8,388,608 pixels；Node/CLI 同步校验的 source/PNG decoded bytes 上限为 128 MiB，JPEG 严格解码另限 8,388,608 pixels 与 64 MiB。

有效替换会从 bytes 派生新的 raster 宽高，并在同一内存 transaction 中原子投影到 UAM 与 Document。后续 Node Backend Save 在同级 staging 中完成全工程写回，并仅在全部成功后切换目录；浏览器 storage 是否具备同等级别的文件系统原子性由 adapter 的 `runProjectWriteTransaction` 能力决定。`ProjectReader` 在请求 `hydrateResourceBytes` 时以可解析且字段合法的 PNG IHDR / JPEG SOF header 覆盖陈旧 XML 尺寸，不在批量水合时扫描完整容器或重复执行像素解码；SVG 继续使用工程声明尺寸。

## 工程 MovieClip 资源属性与 JTA 事务

`package.xml` 与 `package_branch.xml` 的 `movieclip` 资源使用 `atlas` 记录纹理集模式（由 UAM 可选字段 `textureSetMode` 保留），并使用 `smoothing` 记录平滑设置。缺少 `smoothing` 时按 `true` 读取；写回时仅为非默认值输出 `smoothing="false"`。MovieClip 资源使用正式的 `UamMovieClipResource.movieClip` 快照承载 `interval`、`repeatDelay`、`swing`、`smoothing`、可选 `textureSetMode` 和逐帧矩形/附加延迟/sprite id，不读取旧式 `metadata` 属性袋。

`ProjectReader` 水合 JTA v100-v102 时，以 source bytes 派生尺寸、播放 timing 与帧列表；`fps === 0` 按 24 归一，负值无效，毫秒字段使用整数截断。无法解析派生模型时仍保留原始 source bytes 和 XML 属性。JTA 不携带的 `smoothing` 继续以 XML/UAM 为事实来源。

`addResource`、包含 MovieClip 的 `addPackage` 与 `replaceResourceBytes` 会先完成有边界的 JTA 解析，再在同一个原子 transaction 中替换 bytes 和重建模型。解析失败统一返回 `invalid_movie_clip_jta`；UAM project、backend revision/dirty 与 storage 均保持不变。MovieClip 不经过图片 raster worker，所以 Browser 与 Node 使用相同的 Core parser 和派生规则。Save/reload 与 inverse/save/reload 都从持久化的 JTA source 重建同一模型。

公开事务 `setMovieClipResourceProps` 仅更新 `package.xml` / `package_branch.xml` 拥有的 `textureSetMode` 与 `smoothing`（至少提供一个字段），不修改 `.jta` 源字节或由 JTA 派生的帧/播放参数。`textureSetMode` 采用与 `setResourceFolderAtlas` 相同的规范校验：空字符串恢复默认/目录继承（归一化后在 UAM 中省略），非空值仅接受 `"alone"`、`"alone_npot"`、`"alone_mof"` 或 `0..maxAtlasIndex` 范围内无前导零的十进制槽位索引（拒绝 `"default"` 与越界索引；同批扩大上限时须先提交 `updatePackageSettings`）。

## 工程字体资源属性

`package.xml` 与 `package_branch.xml` 中的 `<font>` 节点不具有 `atlas` 属性：位图字体（`.fnt`）通过 `texture` 绑定同包 `ImageResource`（图集归属由关联图片或独立字形图片的 `textureSetMode` / 目录图集决定），外部引擎字体（`.ttf` / `.ttc` / `.otf`）仅承载 `renderMode`（`""` / `"smooth"` / `"smooth_hinted"` / `"raster_hinted"` / `"sdfaa"`）与 `samplePointSize`（非负整数，0 省略写回），不进入 FairyGUI 图集装箱。

公开事务 `setFontResourceProps` 仅更新上述 XML 拥有字段（至少提供一个字段）：位图字体仅允许更新 `textureId`（空字符串清除绑定；非空值在投影状态中必须指向同包有效 `image` 资源，修改不改写 `.fnt` 源字节），外部引擎字体仅允许更新 `renderMode` 与 `samplePointSize`。UAM 通过强类型 `UamFontResource.font` 承载全部 10 项字体属性（`textureId`、`renderMode`、`samplePointSize` 及由 `ProjectReader` 水合和快照规范化从文本/BMF v3 `.fnt` 自动派生的 `ttf`、`tint`、`autoScale`、`hasChannel`、`fontSize`、`xAdvance`、`lineHeight`），不再使用旧式 `metadata`。对于 `spine` / `dragonBones` 骨骼资源，UAM 通过强类型 `UamSkeletonResource.skeleton`（`anchorX`、`anchorY`、`requireIds`、`atlasNames`）与 `dimensions` 承载正式属性，`setSkeletonResourceProps` 支持局部更新并对 `requireIds` 执行同包目标校验。`queryEntity` / `queryEntities` 直接投影强类型 `font` 与 `skeleton` 属性，不暴露任意 `metadata`。

## 资源引用重指向（重复资源合并）

Core 通过统一的引用扫描与规划器（`collectInboundResourceReferences` / `planResourceReferenceRetarget`）和正式事务 `retargetResourceReferences`（`{ kind: 'retargetResourceReferences', from, to, paths?, expectedReferenceCount? }`）支持原子重写指向单个资源的工程级入向引用。扫描与重写覆盖工程 `settings.common`（`font`、`fontScheme`、`buttonClickSound`、`tipsRes`、`scrollBars`）、包 `publish.excludedResourceIds`、字体 `font.textureId`、骨骼 `skeleton.requireIds`、组件属性（含逗号格式的 `hitTest="<imageId>,<x>,<y>"`，不改写单段子节点 ID 形式的 `hitTest`）、显示节点 `resource`/`src`/`url`/`font`/列表项与属性覆盖/组件实例属性/直接 `icon`/`selectedIcon`/`icons`/`sound`、内嵌 UBB 文本字段（`text`、`tooltips`、`title`/`selectedTitle`、`instanceProperties.title`/`selectedTitle` 与 ComboBox 项 `title`、`listItems[].title`/`selectedTitle`、`propertyOverrides[].value`、`gearText`、`gearIcon`）、gears 与 transitions；跨包/同包切换时同步规范化 `displayNode.resource` 的 `packageId` 与 `fileName`。

`retargetResourceReferences` 按顺序参与事务投影（包含同批前置的 `setComponentProps`、`setFontResourceProps`、`updateProjectSettings`、`updatePackageSettings` 等引用变更），可在同一原子批次内组合 `[retargetResourceReferences, removeResource]` / `[retargetResourceReferences, removeComponent]`（重复资源合并），或组合 `[addResource, retargetResourceReferences(paths)]` / `[addComponent, retargetResourceReferences(paths)]`（当目标资源原本已有其他引用时，通过确定性 `paths` 子集实现精确 Undo）。若合并前 `publish.excludedResourceIds` 同时包含 `from` 与 `to`（例如 `[dup, keep]`），重指向会将其就地去重为 `[keep]`；此场景下宿主执行 Undo 时应通过 `updatePackageSettings` 恢复原 `publish.excludedResourceIds`，而非仅按位置路径 `excludedResourceIds[i]` 反向重指向。

安全边界如下：

- `from` 与 `to` 必须存在、不相同、资源 `kind` 相同且所属 `branch` 相同；若提供 `expectedReferenceCount`，必须与本次匹配（或 `paths` 选中）的引用数完全一致。
- 仅限同包的引用槽位（`font.textureId`、逗号模式 `hitTest`、`skeleton.requireIds`、`publish.excludedResourceIds`）拒绝跨包重指向，返回 `invalid_resource_reference`。
- 位图字体 `.fnt` 中的字形 `img=<id>` 引用会以 `retargetable: false` 报告并在重指向时以 `unsupported_resource_mutation` 失败关闭，不改写 `.fnt` 源字节；若对 `image` 执行全量重指向时同包存在未水合 `sourceBytes` 的 `.fnt` 字体，会以 `unavailable_resource_source_bytes` 失败关闭并在 `uninspectedBitmapFonts` 中列出。

## 自定义组件扩展注册表

Core 提供纯数据、浏览器安全的自定义组件扩展注册表 `createComponentExtensionRegistry([{ id, displayName, baseExtensionType }])`（不暴露可变 `Document`、不执行插件回调代码）。每条注册声明唯一标识符 `id`、展示名 `displayName` 及内建基类 `baseExtensionType`（`""` 表示普通 `GComponent`，或为 `Button` / `Label` / `ComboBox` / `ProgressBar` / `Slider` / `ScrollBar`）。

其协议行为与 FairyGUI Editor 的 `customExtention` 一致：组件 XML 保留内建 `extention`（基类为空时省略）与 `customExtention="<id>"`；二进制发布仅编码内建 `extention` 类型码并剥离 `customExtention`；代码生成（`publish` / `buildCodegenClasses`）使用 `customExtensionId` 作为生成类父类，同时继续按内建基类过滤默认成员名。

`componentExtensions` 可选接入 Core 事务（`validateTransactionSupport` / `applyUamTransaction` / `applyUamTransactionAsync`，包含混合行为批次）、Functions（`validateProject` / `applyUamTransactionApp*` / `publish` / `publishBrowser`）与 Backend（`BackendRuntimeOptions.componentExtensions`，在 `capabilities.authoring.componentExtensions` 只读暴露）。配置无效注册表、引用未注册的 `customExtensionId` 或组件/实例属性与 `baseExtensionType` 不匹配时，分别以 `invalid_component_extension_registry`、`unknown_component_extension` 或 `component_extension_base_mismatch` 失败关闭，不修改模型也不写出发布文件（`publish` 与 `publishBrowser` 均同时校验选中包及其传递依赖包中的组件根与组件实例）；未提供 `componentExtensions` 时保持原有内建行为不变。

## 当前发布输出路径解析

发布时显式传入的输出目录优先于设置文件。未传入时，当前选择顺序如下：

1. 活跃分支发布（`branchProcessing = 1` 且指定了非空 `branch`）优先选包级 `branchPath`，再到全局 `branchPath`，最后回退到包级 `path` / 全局 `path`。
2. 主干或保留分支发布选包级 `path`，再到全局 `path`。

选中的相对路径以工程根目录为基准；若以上都未配置，发布不会隐式选择输出目录。

工程及包级 `path` / `branchPath` 先替换 `{publish_file_name}`（不含扩展名）与 `{branch_name}`（活跃分支名，主干为空串），再按 `CustomProperties.json` 的属性顺序替换 `{变量名}`，最后解析相对路径。对于非主干活跃分支发布，若所选路径模板未包含 `{branch_name}`，会在解析后的目录末尾追加 `/<branch>`（与 FairyGUI 编辑器 `PublishHandler` 一致）。未知变量保持原样；显式 `output` 作为调用方路径直接使用。工程及包级 `codePath` 同样展开自定义变量。

浏览器发布（`publishBrowser`）当前支持 `layabox`、`cocoscreator`、`unity`、`threejs` 与 `egret` 目标（`projectType` 可选；省略时读取已加载工程的根 `projectType`，不支持的目标会在 Canvas 检查和文件写入前以 `unsupported_publish_setting` 拒绝，且显式目标覆盖不修改内存 `Document` 的 `projectType`）。浏览器发布兼容 Dedicated Web Worker 环境（仅依赖 `OffscreenCanvas` 与 `createImageBitmap`，不访问 `window`/`document`；若 Worker 内 `createImageBitmap` 拒绝 SVG 且缺少 DOM `Image`，会返回结构化诊断 `decode_capability_unavailable`），在浏览器图集管线中保持内存栅格合成以消除中间 PNG 往返编解码，并支持可选 `concurrency`（`1..8`）、单调 `onProgress` 回调与 `signal`（`AbortSignal` 中止时停止后续任务并返回 `{ success: false }` 及 `publish_aborted` 诊断，不回滚先前已完成包的输出文件）。浏览器发布在显式 `output` 下不会使用工程或包内的桌面输出路径；显式 `branch`、`packages`、`compressed` 与 `atlas` 也保持调用参数优先。未显式覆盖时，持久化的压缩、图集和安全文件扩展名设置按目标能力直接驱动输出（`unity` 固定使用 `bytes` / `_fui.bytes`，`unity`、`cocoscreator` 与 `threejs` 始终拒绝压缩包数据）。浏览器发布的代码生成通过 `codeGeneration` 受控开启：默认（省略或 `'reject'`）在全局允许且任一选中包启用 `genCode` 时，于 Canvas 检查和文件写入前以 `unsupported_publish_setting`（含 `setting` 与 `path`）拒绝；传入 `'skip'`、`false` 或 `{ enabled: false }` 时跳过代码生成而不修改持久化设置；传入 `{ enabled: true, output, outputFileSystem?, overrides? }` 时在受限相对目录 `output` 内运行内置 browser-safe 代码发射器（不加载 Node 插件，忽略 `Publish.json` / `package.xml` 的宿主机磁盘 `codePath` 与工程目录前缀，拒绝越界/绝对路径/模板变量与非法标识符覆盖，并在 `result.codeGeneration` 返回生成结果）。失败结果的 `files` 只包含已经完成 `writeFileRaw` 的文件，因此 `success=false` 且列表非空表示内置输出已部分写入；需要原子发布的宿主必须提供事务式或 staging 输出文件系统。

## 当前发布完整性要求

位图字体在资源筛选前读取所属分支的 `.fnt`，由纹理及字形图片建立发布依赖闭包，包含未显式导出的图片；合并分支时字形引用同步映射到发布 ID。`assets_<branch>` 字体不读取主分支同名 `.fnt`。TTF/TTC/OTF 是引擎字体：文本写入字体资源名称，不生成空位图 Font 项，也不因该字体 URL 增加包依赖。

同一 Document 重复发布时，图集成功生成后替换旧 Atlas/Sprite，生成失败保留之前完整的图集。发布集合由资源导出状态和依赖重新计算，之前生成的 Sprite 不构成新的发布依据。

这些要求是 OpenFairyGUI 当前发布执行时的能力边界，不是新增的编辑器设置字段：

| 条件 | 当前行为 |
|---|---|
| 已解析到发布输出目录 | 必须提供输出文件系统；缺失时不会把流程当作发布成功 |
| 有需要封包的图像或动画帧 | 必须提供 raster encoder、源资源路径和 atlas 输出目录 |
| 图集装箱、图像读取或合成失败 | 中止发布，不生成带透明空洞或缺页的成功结果 |
| 发布集合包含 MovieClip | 按 JTA 长度表读取 PNG / JPEG（可混合）纹理；重复 texture index 复用首次引用帧的 sprite，`-1` 表示空帧。所有选中包会先完成 JTA 解析、严格 PNG/JPEG 校验、引用纹理完整解码与规范化缓存；越界索引、被引用的空纹理、未支持格式、截断数据或解码失败会在创建任何 OpenFairyGUI 内置输出目录或写入内置发布文件前中止整次发布 |
| `SoundResource`、`MiscResource`、`SpineResource`、`DragonBonesResource` 及其依赖复制失败 | 中止发布，不把缺失的 runtime 资源降级为 warning |

未请求任何输出目录时，低层 `publish()` 可以只计算 layout；这不是文件发布，也不会写出二进制或资源文件。标准 Node 工作流应使用 `publishNode()`。

标准 Node adapter 在显式传入 `output` 时，会先把该目录复制到同级 staging 目录，完整发布成功后再以目录切换提交；内置 runtime 输出或 `onPublishEnd` 失败时，原输出目录保持不变。按工程/包设置解析出的多个输出目录、自定义低层文件系统、输出目录外的 codegen，以及插件通过 `basePath` 或其他路径产生的副作用不在这项目录级保证内，应由宿主或插件提供自己的 staging/回滚策略。

`publishNode()` 成功返回 `{ files: [{ path, size }] }`，记录内置文件系统与图集 writer 实际写入的文件，路径为提交后的绝对路径、size 为字节数；测量在暂存目录提交前完成。清单包含经 publish 文件系统写入的代码，不含旧目录未改动文件、删除项或插件绕开该文件系统的任意 I/O。失败仍抛错，不返回成功清单。CLI `publish --json` 直接包装这一结果，不自行推测输出文件名；机器输出与退出码见[可运行示例](./guide/examples.md)。文件命名与二进制协议未因此改变。

## 代码生成的当前实现范围

OpenFairyGUI 当前已经把“代码生成”接入现有 `publish` 流程，但实现范围仍是**正式收口的一条首发口径**，不是编辑器全部模板矩阵。

| 条件 | 当前行为 |
|---|---|
| 全局 `codeGeneration.allowGenCode=false` | 不生成代码 |
| 包级 `publish@genCode=false` 或未开启 | 该包不生成代码 |
| 包级 `publish@codePath` 有值 | 优先使用包级代码输出路径 |
| 包级 `publish@codePath` 为空 | 回退到全局 `codeGeneration.codePath` |
| Unity 项目，且 `codeType` 为空字符串 | 生成 Unity 风格 `.cs` 代码 |
| Laya / Cocos Creator / ThreeJS / Egret 项目 | 生成共享的 `fgui` TypeScript 代码 |
| Cocos2dx 项目，且 `codeType` 为空字符串 | 生成 Cocos2d-x C++ `.h` / `.cpp` 代码（`fairygui::`、`CREATE_FUNC`、C++11 嵌套命名空间） |
| Unreal 项目，且 `codeType` 为空字符串 | 生成 Unreal C++ `.h` / `.cpp` 代码（`UCLASS`、`GENERATED_BODY`、`U`/`F` 前缀、`.generated.h` 末尾引入） |
| 其他项目类型 | 当前未实现，跳过生成 |

当前正式落地的代码生成口径如下：

包名、组件名和成员名中的汉字转为逐字拼音，ASCII 名称保持原有大小写规则；多音字采用词典默认读音。组件按 ID 排序后分配名称；同一包内重名或仅大小写不同的类名依次加 `_2`、`_3`，并避开 Binder 名称。成员名冲突也分配唯一后缀。引用类型、文件名和 Binder 使用同一组最终类名。

| Lane | 输出项 | 当前行为 |
|---|---|---|
| Unity + 空 `codeType` | 输出目录 | `codePath/<规范化包名>/` |
| Unity + 空 `codeType` | 组件类 | 每个导出组件生成一个 `.cs` 类文件 |
| Unity + 空 `codeType` | Binder | 每个包生成一个 `包名Binder.cs` |
| Unity + 空 `codeType` | 清理规则 | 只清理当前包输出目录下、带 FairyGUI 自动生成标记的旧 `.cs` 文件 |
| 共享 `fgui` TypeScript 模式（Layabox / Cocos Creator / ThreeJS / Egret） | 输出目录 | `codePath/<规范化包名>/` |
| 共享 `fgui` TypeScript 模式（Layabox / Cocos Creator / ThreeJS / Egret） | 组件类 | 每个导出组件生成一个 `.ts` 类文件 |
| 共享 `fgui` TypeScript 模式（Layabox / Cocos Creator / ThreeJS / Egret） | Binder | 每个包生成一个 `包名Binder.ts` |
| 共享 `fgui` TypeScript 模式（Layabox / Cocos Creator / ThreeJS / Egret） | 运行时口径 | 使用 `fgui` 与 `UIObjectFactory.setExtension(...)` |
| 共享 `fgui` TypeScript 模式（Layabox / Cocos Creator / ThreeJS / Egret） | 清理规则 | 只清理当前包输出目录下、带 FairyGUI 自动生成标记的旧 `.ts` 文件 |
| Cocos2dx C++ 模式（空 `codeType`） | 输出文件 | 每个导出组件生成 `<类名>.h` / `<类名>.cpp`，每个包生成 `<包名>Binder.h` / `<包名>Binder.cpp` |
| Cocos2dx C++ 模式（空 `codeType`） | 运行时口径 | 使用 `fairygui::`、`CREATE_FUNC`、`GController` 与 `UIObjectFactory::setPackageItemExtension(...)`，按 `::` 拆分 C++11 嵌套 `namespace` |
| Cocos2dx C++ 模式（空 `codeType`） | 清理规则 | 只清理当前包输出目录下、带 FairyGUI 自动生成标记的旧 `.h` / `.cpp` 文件 |
| Unreal C++ 模式（空 `codeType`） | 输出文件 | 每个导出组件生成 `<类名>.h` / `<类名>.cpp`（`U<类名>`），每个包生成 `<包名>Binder.h` / `<包名>Binder.cpp`（`F<包名>Binder`） |
| Unreal C++ 模式（空 `codeType`） | 运行时口径 | 遵循 UHT 约束（无 `namespace`、`.generated.h` 位于最后、`UPROPERTY(Transient)`、`UG*` / `UGController` / `UTransition`、`FUIObjectFactory::SetExtension(...)`） |
| Unreal C++ 模式（空 `codeType`） | 清理规则 | 只清理当前包输出目录下、带 FairyGUI 自动生成标记的旧 `.h` / `.cpp` 文件 |

说明：
- 这里描述的是 OpenFairyGUI 当前已实现行为，不等同于 FairyGUI 编辑器所有项目类型 / `codeType` 模板都已支持。
- 这里的 `fgui` TypeScript 代码生成口径已经不再依赖 `codeType` 字段分流；Layabox、Cocos Creator、ThreeJS 与 Egret 共用 TS 发射器底座：Cocos Creator 生成文件显式导入 `fairygui-cc`，ThreeJS 显式导入 `fairygui-three`，Layabox 使用宿主提供的全局 `fgui` 并输出 ES 模块，Egret 输出包裹在 `namespace <包命名空间>` 中的无导入类并消费全局 `fgui`。
- `publish` 流程支持通过 `CodegenEmitter` 扩展代码生成：OpenFairyGUI publish 插件既可使用全量 `genCode` hook 接管代码生成，也可导出轻量的 `codegenEmitters` 复用内置的包规划、标识符归一化、安全文件名校验与旧文件清理。插件目录、生命周期、失败降级，以及与 FairyGUI 编辑器插件的关系见 [Publish 插件](./publish-plugins.md)。
- `publishCodeGeneration` 支持非破坏性 `overrides`（`publish` / `publishNode` / `publishBackendSession` 也可通过 `codeGeneration: boolean | PublishCodeGenerationOverrides` 在不修改源 `Document` 或 `Publish.json` 的前提下覆盖 `codePath`、`codeType`、前缀、`packageName`、`forceAllPackages` 等配置），并返回 `{ emitterId?, packages, files, deletedFiles }`；`publishNode` 与 `publishBackendSession` 在触发代码生成时同步在结果中返回 `codeFiles`、`deletedCodeFiles` 与 `codeEmitterId`，显式指定 `codePath` 时通过 `codeGenerationFs` 实施路径防逃逸与符号链接限制；`publishBrowser` 通过 `codeGeneration: { enabled: true, output, outputFileSystem?, overrides? }` 复用同一套内置发射器，并强制将写入与旧文件清理约束在受限相对目录 `output` 内（结果通过 `result.codeGeneration` 返回）。

## 包级图集设置真实属性

`AtlasSettings` 是单个图集项的真实属性对象：

| 属性 | 含义 |
|---|---|
| `name` | 图集名称 |
| `compression` | 是否压缩 |
| `extractAlpha` | 是否提取 alpha |
| `packSettings` | 打包参数对象 |

其中 `packSettings` 由 `PackSettings` 承载，编辑器通过它控制更细的打包行为。

## 默认值

以下默认值来自编辑器 `GlobalPublishSettings.read()` 的真实行为：

| 属性 | 默认值 / 规则 |
|---|---|
| `path` | 空字符串 |
| `branchPath` | 空字符串 |
| `packageCount` | `2` |
| `compressDesc` | `true` |
| `binaryFormat` | `true` |
| `includeHighResolution` | `0` |
| `branchProcessing` | `0` |
| `classNamePrefix` | `UI_` |
| `memberNamePrefix` | `m_` |
| `ignoreNoname` | `false` |
| `codeType` | 空字符串 |
| `allowGenCode` | `true` |
| `atlasSetting.maxSize` | `2048` |
| `atlasSetting.paging` | `true` |
| `atlasSetting.sizeOption` | `pot` |
| `atlasSetting.forceSquare` | `false` |
| `atlasSetting.allowRotation` | `false` |
| `atlasSetting.trimImage` | 项目版本号 `>= 500` 时默认 `true`，否则使用旧默认逻辑 |
| `jpegQuality` | `80` |

说明：上表记录的是 FairyGUI 编辑器初始化设置时的默认值；在 OpenFairyGUI 程序化调用中，当 `Publish.json` 缺省某字段且未传入显式覆盖时，`resolvePublishOptions` / `resolveCodeGenerationSettings` 使用保守的缺省回退值（`compressDesc: false`、`powerOfTwo: false`、`trimImage: false`、`ignoreNoname: false`），并在 `Publish.json` 显式配置了字段时严格以工程配置为准。

## `fileExtension` 的当前实现规则

`fileExtension` 在 OpenFairyGUI 当前实现中不是完整复刻编辑器全部项目类型矩阵，而是基于已落地的发布逻辑生效。当前正式行为如下：

| 场景 | 结果 |
|---|---|
| Unity 项目 | 固定为 `bytes`，文件名按 `ProjectType.Unity` 规则追加 `_fui` 后缀（`<publishName>_fui.<ext>`） |
| Cocos Creator 项目，且 `Publish.json` 显式设置了 `fileExtension` | 使用设置值（`<publishName>.<ext>`） |
| Cocos Creator 项目，且 `Publish.json` 未显式设置 `fileExtension` | 默认使用 `bin` |
| 其他非 Unity 项目，且 `Publish.json` 显式设置了 `fileExtension` | 使用设置值（不追加 `_fui`） |
| 其他非 Unity 项目，且 `Publish.json` 未显式设置 `fileExtension` | 回退为 `fui` |
| `Flash`、`Starling`、`Haxe` 项目 | 仅支持工程 XML / UAM 读写，不支持现代 V7 二进制发布；调用 `resolvePublishOptions` / `publish` 会直接报错拒绝 |

### CLI 显式目标覆盖

`ofgui publish --project-type layabox` 表示按 Layabox 目标发布，而不只是修改工程类型字段。命令会在读取工程设置后应用以下目标规则：

- 描述文件扩展名使用 `fui`
- atlas 禁止旋转，确保产物可由当前 FairyGUI-Layabox 运行时正确消费

`includeHighResolution`、压缩、atlas 尺寸、分页和裁边等 Layabox 支持的设置默认继续使用工程配置。若发布期需要临时覆盖高分辨率位掩码而不修改 `Publish.json`，可在 CLI 传入 `--include-high-resolution <0..7>` 或 `--no-high-resolution`（等价 `0`，二者互斥），或在编程 API 的 `resolvePublishOptions()`、`publish()`、`publishNode()`、`publishBrowser()` 中传入 `includeHighResolution`（合法整数位掩码 `0..7`）。未提供 `--project-type` 时，仍遵循上表的工程设置规则。

Unity、Cocos Creator、ThreeJS、Cocos2dx 与 Unreal 运行时不解压二进制描述文件，因此这些目标始终输出未压缩数据。若 API 或 CLI 对它们显式请求 `compressed=true` / `--compressed`，发布会直接报错；工程中持久化的 `compressDesc` 不会覆盖该目标约束。Layabox 与 Egret 继续使用工程中的压缩设置。

当前仓库已正式覆盖并由固定版本配对样例验证的非 Unity 二进制发布口径包括：
- Layabox：样例工程使用 `binaryFormat=true` 和 `fileExtension="fui"`，发布结果为 `包名.fui`，强制禁用图集旋转
- Cocos Creator：样例工程使用 `binaryFormat=true`、未压缩（`compressDesc=false`）、默认 `fileExtension="bin"` 与顺时针旋转图集（`rotationDir = 1`），发布结果为 `包名.bin`
- ThreeJS：样例工程使用 `binaryFormat=true`、未压缩（`compressDesc=false`）与默认 `fileExtension="fui"`，发布结果为 `包名.fui`，强制禁用图集旋转（规避上游运行时 `NGraphics` 旋转 UV 循环缺陷）
- Egret：样例工程使用 `binaryFormat=true`、可选压缩（`Zlib.RawInflate`）、默认 `fileExtension="fui"` 与顺时针旋转图集（`rotationDir = 1`），发布结果为 `包名.fui`
- Cocos2dx：样例工程使用 `binaryFormat=true`、未压缩（运行时不解压）、默认 `fileExtension="fui"`、顺时针旋转图集（`rotationDir = 1`）与 `!a` Alpha 分离贴图，发布结果为 `包名.fui`
- Unreal：样例工程使用 `binaryFormat=true`、未压缩（运行时不解压）、默认 `fileExtension="fui"` 与逆时针旋转图集（`rotationDir = 0`），发布结果为 `包名.fui`

编辑器文档中其他项目类型的默认扩展名矩阵，目前**不应**直接视为 OpenFairyGUI 已实现行为；若仓库尚未实现对应项目类型发布规则，应从当前实现文档中删除，或明确标注为“未实现”。

## `fileExtension` 的编辑器参考矩阵

下面这张表保留的是 FairyGUI 编辑器侧的项目类型规则，用作后续实现对齐时的参考索引；**它不代表当前 OpenFairyGUI 已全部实现这些项目类型的发布行为**。

| 项目类型 | 结果 |
|---|---|
| Unity | 固定为 `bytes` |
| Cocos2dx / Vision | `binaryFormat=true` 时为 `fui`，否则为 `bytes` |
| Cry / Monogame / Corona | 固定为 `fui` |
| CocosCreator | 未显式设置时默认 `bin` |
| H5 项目 | 未显式设置时默认 `fui` |
| 其他项目 | 未显式设置时默认 `zip` |

## 高分辨率与分支相关属性

| 属性 | 含义 |
|---|---|
| `includeHighResolution` | 位掩码字段，用于表示是否包含 `2x` / `3x` / `4x` 资源 |
| `branchProcessing` | 分支处理模式 |
| `branchPath` | 分支输出路径 |
| `seperatedAtlasForBranch` | 分支 atlas 是否单独输出 |

`includeHighResolution` 可以理解为 `2x`、`3x`、`4x` 资源开关对应的位掩码字段：`@2x=1`、`@3x=2`、`@4x=4`（合法值 `0..7`）。编辑器的 `include2x`、`include3x`、`include4x` 是分别对应这三个位的布尔访问器。发布期可通过 `resolvePublishOptions()` / `publish()` / `publishNode()` / `publishBrowser()` 的 `includeHighResolution` 选项或 CLI 的 `--include-high-resolution <0..7>` / `--no-high-resolution` 在不改写 `Publish.json` 的前提下临时覆盖该位掩码。

发布流程只发现并链接工程中已经存在的同路径、同分支、同类型 `@2x` / `@3x` / `@4x` 资源，例如 `icon.png` 对应 `icon@2x.png`。它们会作为独立 `image` / `movieclip` package item 写入，再由基础 item 的 high-resolution 列表引用；发布期不会主动把原始位图缩放或放大生成高分辨率资源。

`branchProcessing` 当前可见语义如下：

| 值 | 编辑器行为 |
|---|---|
| `0` | `主干包含所有分支`，发布结果保留主干与全部分支内容，输出路径使用 `path` |
| `1` | `主干合并活跃分支`，发布结果只保留主干与当前活跃分支合并后的内容；主干输出到 `path`，非主干分支输出到 `branchPath/<branch>`（模板未显式包含 `{branch_name}` 时自动追加 `/<branch>`） |

`seperatedAtlasForBranch` 当前可见语义如下：

| 条件 | 编辑器行为 |
|---|---|
| `branchProcessing=0` 且 `seperatedAtlasForBranch=false` | 主干与分支资源可以进入同一组 atlas 页 |
| `branchProcessing=0` 且 `seperatedAtlasForBranch=true` | 主干 atlas 与分支 atlas 分开输出；分支 atlas 文件名带 `_branchName` 后缀，例如 `atlas0_dev.png` |
| `branchProcessing=1` | 发布结果已完成分支合并，`seperatedAtlasForBranch` 不再单独生效 |

## 编辑器写回行为

编辑器在写回 `Publish.json` 时，当前规则包括：

| 项目 | 写回规则 |
|---|---|
| `branchPath` | 仅在有值时写出 |
| `fileExtension` | 仅项目支持自定义扩展名时写出 |
| `includeHighResolution` | 仅大于 `0` 时写出 |
| `branchProcessing` | 仅大于 `0` 时写出 |
| `atlasSetting.maxSize` | 非 `2048` 时写出 |
| `atlasSetting.paging` | 为 `true` 时写出 |
| `atlasSetting.forceSquare` | 为 `true` 时写出 |
| `atlasSetting.allowRotation` | 为 `true` 时写出 |
| `atlasSetting.trimImage` | 为 `true` 时写出 |
| `compressPNG` / `jpegQuality` | 仅项目不支持 atlas 时写出 |

## 工程写回联动边界

组件 XML 往返保留受支持的属性值和有序子节点，不承诺保留源文本的属性排列。属性排列不承载语义；Gear、relation、扩展覆盖及列表条目等子节点仍按各自协议顺序处理。

恢复工程中的图片可省略 `package.xml` 的 `width`、`height`，以免把发布资源推导尺寸当作原工程显式声明；图片重建仍保留可用尺寸。该省略规则不改变普通工程中已声明尺寸的写回。

恢复生成的字体纹理和字形图片在相同包与分支中跟随对应字体，纹理先于字形，同类图片按资源 ID 顺序排列；这不改变资源的 ID、引用或图片内容。

工程根 `.fairy` 文件的 `projectDescription.id / type / version` 统一通过 XML 属性渲染器写出；引号、
尖括号、换行和 `&` 等字符会转义，并在再次读取时还原为原属性值，不会形成额外 XML 属性。

发布设置不改变 `component.xml` 的 authoring 属性语义。工程读写会独立保留组件根属性、根组件
`customProperty` 定义，以及组件引用的 `Button`、`Label`、`ComboBox`、`ProgressBar`、`Slider`、
`ScrollBar` 实例扩展覆盖；对应 XML 协议见 [Project XML 属性协议](./project-xml-attribute-reference.md)。

列表与树节点的布局、渲染顺序、滚动区域、静态条目和树行为属性也按该 XML 协议独立读写；
其中 `renderOrder="arch"` 使用 `apex` 记录顶点子项，树节点通过 `treeView`、`indent` 和
`clickToExpand` 保留树行为。

## 文档边界

| 项目 | 约束 |
|---|---|
| 本文关注点 | 只记录编辑器真实属性、默认值和序列化规则 |
| 不写内容 | 不引入项目内部类型、字段映射或实现细节 |
| 文档边界 | 本页只描述编辑器设置协议本身，不描述具体项目如何消费这些属性 |

包描述中的资源顺序在工程读写后保持。组件实例 `<Button>` 的 controller、page、checked、sound、volume 与 `<Label>` 的 prompt 在读写中保留；未指定 titleColor 表示不覆盖，显式黑色仍作为覆盖写回。

Label 实例目前可写回经过验证的 prompt 属性，包括显式空字符串。包含 restrict、非默认 maxLength/keyboardType/password，或 null prompt 的二进制输入设置，尚无已核验的工程 XML 表达；工程写入会在修改文件前抛出 project_io_error，不静默丢弃。
