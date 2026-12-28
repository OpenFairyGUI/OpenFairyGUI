import { GearType, PropertyType } from '../constants.js';
import type { Document } from '../document.js';
import type { GObject } from '../properties/g-object.js';
import type {
	UamAnimationGearBinding,
	UamAssetResource,
	UamButtonNode,
	UamColorGearBinding,
	UamComboBoxNode,
	UamComponentInstanceProperties,
	UamComponentModel,
	UamComponentProperties,
	UamComponentResource,
	UamControllerModel,
	UamDisplay2GearBinding,
	UamDisplayGearBinding,
	UamDisplayNode,
	UamDisplayNodeBase,
	UamFontSizeGearBinding,
	UamGearBinding,
	UamIconGearBinding,
	UamLabelNode,
	UamLookGearBinding,
	UamMovieClipNode,
	UamProject,
	UamProgressBarNode,
	UamRichTextNode,
	UamScrollBarNode,
	UamSizeGearBinding,
	UamSliderNode,
	UamTextGearBinding,
	UamTextInputNode,
	UamTextNode,
	UamXYGearBinding,
} from './model.js';
import { cloneListItems, cloneSettings, liftEdgeInsets, liftRelations } from './bridge-shared.js';

type LiftableDisplayNodeBase = {
	getId(): string;
	getName(): string;
	getX(): number;
	getY(): number;
	getWidth(): number;
	getHeight(): number;
	getLocked(): boolean;
	getAspect(): boolean;
	getMinWidth(): number;
	getMaxWidth(): number;
	getMinHeight(): number;
	getMaxHeight(): number;
	getPivotX(): number;
	getPivotY(): number;
	getPivotAsAnchor(): boolean;
	getScaleX(): number;
	getScaleY(): number;
	getSkewX(): number;
	getSkewY(): number;
	getVisible(): boolean;
	getTouchable(): boolean;
	getGrayed(): boolean;
	getAlpha(): number;
	getRotation(): number;
	getTooltips(): string;
	getBlendMode(): string;
	getFilter(): string;
	getFilterData(): string;
	getCustomData(): string;
	getRelations(): ReturnType<GObject['getRelations']>;
	listGears(): ReturnType<GObject['listGears']>;
};

type LiftableComponentDerivedControl = LiftableDisplayNodeBase & {
	getGroup(): string;
	getSrc(): string;
	getPackageId(): string;
	getPageController(): string;
	getFileName(): string;
};

type LiftableTitleControl = LiftableComponentDerivedControl & {
	getTitle(): string;
	getIcon(): string;
	getTitleColor(): string;
	getTitleFontSize(): number;
	getSound(): string;
	getSoundVolumeScale(): number;
};

type LiftedDisplayNodeBase = Omit<UamDisplayNodeBase, 'kind'>;
type LiftedGroupableDisplayNodeBase = LiftedDisplayNodeBase & Pick<UamButtonNode, 'group'>;

type LiftedComponentDerivedControlBase = LiftedGroupableDisplayNodeBase &
	Pick<UamButtonNode, 'src' | 'packageId' | 'pageController' | 'fileName'>;
type LiftedTitleControlBase = LiftedComponentDerivedControlBase &
	Pick<UamButtonNode, 'title' | 'icon' | 'titleColor' | 'titleFontSize' | 'sound' | 'soundVolumeScale'>;

function liftDisplayNodeBase(child: LiftableDisplayNodeBase): LiftedDisplayNodeBase {
	return {
		id: child.getId(),
		name: child.getName(),
		position: { x: child.getX(), y: child.getY() },
		size: { width: child.getWidth(), height: child.getHeight() },
		locked: child.getLocked(),
		aspect: child.getAspect(),
		minSize: { width: child.getMinWidth(), height: child.getMinHeight() },
		maxSize: { width: child.getMaxWidth(), height: child.getMaxHeight() },
		pivot: { x: child.getPivotX(), y: child.getPivotY() },
		pivotAsAnchor: child.getPivotAsAnchor(),
		scale: { x: child.getScaleX(), y: child.getScaleY() },
		skew: { x: child.getSkewX(), y: child.getSkewY() },
		visible: child.getVisible(),
		touchable: child.getTouchable(),
		grayed: child.getGrayed(),
		alpha: child.getAlpha(),
		rotation: child.getRotation(),
		tooltips: child.getTooltips(),
		blendMode: child.getBlendMode() as UamDisplayNodeBase['blendMode'],
		filter: child.getFilter(),
		filterData: child.getFilterData(),
		customData: child.getCustomData(),
		relations: liftRelations(child.getRelations()),
		gears: liftGears(child.listGears()),
	};
}

function liftComponentDerivedControlBase(child: LiftableComponentDerivedControl): LiftedComponentDerivedControlBase {
	return {
		...liftDisplayNodeBase(child),
		group: child.getGroup(),
		src: child.getSrc(),
		packageId: child.getPackageId(),
		...(child.getPageController() ? { pageController: child.getPageController() } : {}),
		...(child.getFileName() ? { fileName: child.getFileName() } : {}),
	};
}

function liftTitleControlBase(child: LiftableTitleControl): LiftedTitleControlBase {
	return {
		...liftComponentDerivedControlBase(child),
		title: child.getTitle(),
		icon: child.getIcon(),
		titleColor: child.getTitleColor(),
		titleFontSize: child.getTitleFontSize(),
		sound: child.getSound(),
		soundVolumeScale: child.getSoundVolumeScale(),
	};
}

type LiftableAssetResource = {
	propertyType: string;
	getId(): string;
	getName(): string;
	getPath(): string;
	getExported(): boolean;
	getFavorite(): boolean;
	getBranch(): string;
	getBranchItemIds(): string[];
	getSourceData?(): {
		getURI(): string;
		getData(): Uint8Array | null;
	} | null;
};

function liftAssetSourceData(resource: LiftableAssetResource): Pick<UamAssetResource, 'sourceBytes' | 'sourcePath'> {
	const buffer = resource.getSourceData?.();
	if (!buffer) return {};
	const sourceBytes = buffer.getData();
	return {
		...(sourceBytes ? { sourceBytes: new Uint8Array(sourceBytes) } : { sourceBytes: null }),
		...(buffer.getURI() ? { sourcePath: buffer.getURI() } : {}),
	};
}

function baseAssetResource<TKind extends UamAssetResource['kind']>(kind: TKind, resource: LiftableAssetResource) {
	return {
		kind,
		id: resource.getId(),
		name: resource.getName(),
		path: resource.getPath(),
		exported: resource.getExported(),
		favorite: resource.getFavorite(),
		branch: resource.getBranch(),
		branchItemIds: resource.getBranchItemIds(),
		...liftAssetSourceData(resource),
	};
}

function liftAssetResource(resource: LiftableAssetResource): UamAssetResource {
	if (resource.propertyType === PropertyType.IMAGE_RESOURCE) {
		const image = resource as ReturnType<Document['createImageResource']>;
		const scale9Grid = image.getScale9Grid();
		return {
			...baseAssetResource('image', image),
			fileName: image.getFileName(),
			dimensions: {
				width: image.getWidth(),
				height: image.getHeight(),
			},
			image: {
				textureSetMode: image.getTextureSetMode(),
				qualityOption: image.getQualityOption(),
				quality: image.getQuality(),
				smoothing: image.getSmoothing(),
				duplicatePadding: image.getDuplicatePadding(),
				...(image.getDisableTrim() ? { disableTrim: true } : {}),
				scaleOption: image.getScaleOption() as 0 | 1 | 2,
				scale9Grid: scale9Grid ? [...scale9Grid] : null,
				tileGridIndice: image.getTileGridIndice(),
			},
		};
	}
	if (resource.propertyType === PropertyType.MOVIE_CLIP_RESOURCE) {
		const movieClip = resource as ReturnType<Document['createMovieClipResource']>;
		return {
			...baseAssetResource('movieClip', movieClip),
			fileName: movieClip.getFileName(),
			dimensions: {
				width: movieClip.getWidth(),
				height: movieClip.getHeight(),
			},
			movieClip: {
				...(movieClip.getTextureSetMode() ? { textureSetMode: movieClip.getTextureSetMode() } : {}),
				interval: movieClip.getInterval(),
				repeatDelay: movieClip.getRepeatDelay(),
				swing: movieClip.getSwing(),
				smoothing: movieClip.getSmoothing(),
				frames: movieClip.listFrames().map((frame) => ({
					rectX: frame.getRectX(),
					rectY: frame.getRectY(),
					rectWidth: frame.getRectWidth(),
					rectHeight: frame.getRectHeight(),
					addDelay: frame.getAddDelay(),
					spriteId: frame.getSpriteId(),
				})),
			},
		};
	}
	if (resource.propertyType === PropertyType.SOUND_RESOURCE) {
		const sound = resource as ReturnType<Document['createSoundResource']>;
		return {
			...baseAssetResource('sound', sound),
			file: sound.getFile(),
			dimensions: null,
			metadata: null,
		};
	}
	if (resource.propertyType === PropertyType.MISC_RESOURCE) {
		const misc = resource as ReturnType<Document['createMiscResource']>;
		return {
			...baseAssetResource('misc', misc),
			file: misc.getFile(),
			dimensions: null,
			metadata: null,
		};
	}
	if (resource.propertyType === PropertyType.SWF_RESOURCE) {
		const swf = resource as ReturnType<Document['createSwfResource']>;
		return {
			...baseAssetResource('swf', swf),
			file: swf.getFile(),
			dimensions: null,
			metadata: null,
		};
	}
	if (resource.propertyType === PropertyType.FONT_RESOURCE) {
		const font = resource as ReturnType<Document['createFontResource']>;
		return {
			...baseAssetResource('font', font),
			fileName: font.getFileName(),
			font: {
				textureId: font.getTextureId(),
				renderMode: font.getRenderMode(),
				samplePointSize: font.getSamplePointSize(),
				ttf: font.getTtf(),
				tint: font.getTint(),
				autoScale: font.getAutoScale(),
				hasChannel: font.getHasChannel(),
				fontSize: font.getFontSize(),
				xAdvance: font.getXAdvance(),
				lineHeight: font.getLineHeight(),
			},
		};
	}
	if (
		resource.propertyType === PropertyType.SPINE_RESOURCE ||
		resource.propertyType === PropertyType.DRAGON_BONES_RESOURCE
	) {
		const skeleton = resource as ReturnType<Document['createSpineResource']>;
		return {
			...baseAssetResource(
				resource.propertyType === PropertyType.SPINE_RESOURCE ? 'spine' : 'dragonBones',
				skeleton,
			),
			file: skeleton.getFile(),
			dimensions: {
				width: skeleton.getWidth(),
				height: skeleton.getHeight(),
			},
			skeleton: {
				anchorX: skeleton.getAnchorX(),
				anchorY: skeleton.getAnchorY(),
				requireIds: skeleton.getRequireIds(),
				atlasNames: skeleton.getAtlasNames(),
			},
		};
	}
	throw new Error(`UAM lift does not support resource type "${resource.propertyType}" in Gate A.`);
}

function parseNumber(raw: string | undefined, fallback: number): number {
	if (raw === undefined || raw === '') return fallback;
	const value = Number(raw);
	return Number.isFinite(value) ? value : fallback;
}

function parseBool(raw: string | undefined, fallback: boolean): boolean {
	if (raw === undefined || raw === '') return fallback;
	const normalized = raw.toLowerCase();
	if (normalized === '1' || normalized === 'true' || normalized === 'p') return true;
	if (normalized === '0' || normalized === 'false' || normalized === 's') return false;
	return fallback;
}

function parseLookGearValue(value: string | null) {
	if (!value || value === '-') return null;
	const parts = value.split(',');
	return {
		alpha: parseNumber(parts[0], 1),
		rotation: parseNumber(parts[1], 0),
		grayed: parseBool(parts[2], false),
		touchable: parseBool(parts[3], true),
	};
}

function parseGenericGearValue(
	kind: Exclude<UamGearBinding['kind'], 'display' | 'display2' | 'look'>,
	value: string | null,
) {
	if (kind === 'text') return value === null ? null : { text: value };
	if (kind === 'icon') return value === null ? null : { icon: value };
	if (!value || value === '-') return null;
	const parts = value.split(',');
	switch (kind) {
		case 'xy':
			return {
				x: parseNumber(parts[0], 0),
				y: parseNumber(parts[1], 0),
				...(parts.length > 2 ? { px: Number(parts[2]), py: Number(parts[3]) } : {}),
			};
		case 'size':
			return {
				width: parseNumber(parts[0], 0),
				height: parseNumber(parts[1], 0),
				scaleX: parseNumber(parts[2], 1),
				scaleY: parseNumber(parts[3], 1),
			};
		case 'color':
			return {
				color: parts[0] || '#ffffff',
				outlineColor: parts[1] || null,
			};
		case 'animation':
			return {
				frame: parseNumber(parts[0], 0),
				playing: parseBool(parts[1], true),
				animationName: parts[2] ?? '',
				skinName: parts[3] ?? '',
			};
		case 'fontSize':
			return { fontSize: parseNumber(parts[0], 12) };
	}
}

function liftGears(gears: ReturnType<GObject['listGears']>): UamGearBinding[] {
	return gears.map((gear) => {
		const pages = gear.getPages() ? gear.getPages().split(',') : [];
		if (gear.getGearType() === GearType.Display) {
			return {
				kind: 'display',
				name: gear.getName(),
				controllerName: gear.getController()?.getName() ?? '',
				visibleOnPageIds: pages,
			} satisfies UamDisplayGearBinding;
		}
		if (gear.getGearType() === GearType.Display2) {
			return {
				kind: 'display2',
				name: gear.getName(),
				controllerName: gear.getController()?.getName() ?? '',
				visibleOnPageIds: pages,
				condition: gear.getCondition(),
			} satisfies UamDisplay2GearBinding;
		}
		if (gear.getGearType() !== GearType.Look) {
			const gearKinds = new Map<number, Exclude<UamGearBinding['kind'], 'display' | 'display2' | 'look'>>([
				[GearType.XY, 'xy'],
				[GearType.Size, 'size'],
				[GearType.Color, 'color'],
				[GearType.Animation, 'animation'],
				[GearType.Text, 'text'],
				[GearType.Icon, 'icon'],
				[GearType.FontSize, 'fontSize'],
			]);
			const kind = gearKinds.get(gear.getGearType());
			if (!kind) {
				throw new Error(`UAM lift does not support gear type "${gear.getGearType()}" in Gate A.`);
			}
			const stringValues = kind === 'text' || kind === 'icon';
			const pageValues = gear.getPageValues();
			const values = stringValues ? [] : gear.getValues() ? gear.getValues().split('|') : [];
			const defaultValue = gear.getDefaultValue() === null ? null : `${gear.getDefaultValue()}`;
			const base = {
				name: gear.getName(),
				controllerName: gear.getController()?.getName() ?? '',
				states: pages.map((pageId, index) => ({
					pageId,
					value: parseGenericGearValue(
						kind,
						stringValues ? (pageValues[pageId] ?? null) : (values[index] ?? null),
					),
				})),
				defaultValue: parseGenericGearValue(kind, defaultValue),
				condition: gear.getCondition(),
				positionsInPercent: gear.getPositionsInPercent(),
				tween: gear.getTween(),
				tweenDuration: gear.getTweenDuration(),
				tweenDelay: gear.getTweenDelay(),
				easeType: gear.getEaseType(),
				customEasePath: gear.getCustomEasePath(),
			};
			switch (kind) {
				case 'xy':
					return { kind, ...base } as UamXYGearBinding;
				case 'size':
					return { kind, ...base } as UamSizeGearBinding;
				case 'color':
					return { kind, ...base } as UamColorGearBinding;
				case 'animation':
					return { kind, ...base } as UamAnimationGearBinding;
				case 'text':
					return { kind, ...base } as UamTextGearBinding;
				case 'icon':
					return { kind, ...base } as UamIconGearBinding;
				case 'fontSize':
					return { kind, ...base } as UamFontSizeGearBinding;
			}
		}
		const values = gear.getValues() ? gear.getValues().split('|') : [];
		const defaultValue = `${gear.getDefaultValue() ?? ''}`;

		return {
			kind: 'look',
			name: gear.getName(),
			controllerName: gear.getController()?.getName() ?? '',
			states: pages.map((pageId, index) => ({
				pageId,
				value: parseLookGearValue(values[index] ?? null),
			})),
			defaultValue: parseLookGearValue(defaultValue),
			condition: gear.getCondition(),
			positionsInPercent: gear.getPositionsInPercent(),
			tween: gear.getTween(),
			tweenDuration: gear.getTweenDuration(),
			tweenDelay: gear.getTweenDelay(),
			easeType: gear.getEaseType(),
			customEasePath: gear.getCustomEasePath(),
		} satisfies UamLookGearBinding;
	});
}

export function liftDisplayNode(child: GObject): UamDisplayNode {
	if (child.propertyType === PropertyType.G_IMAGE) {
		const image = child as ReturnType<Document['createGImage']>;
		return {
			kind: 'image',
			...liftDisplayNodeBase(image),
			group: image.getGroup(),
			resource: { packageId: image.getPackageId() || undefined, resourceId: image.getSrc() },
			...(image.getFileName() ? { fileName: image.getFileName() } : {}),
			color: image.getColor(),
			flip: image.getFlip(),
			fillMethod: image.getFillMethod(),
			fillOrigin: image.getFillOrigin(),
			fillClockwise: image.getFillClockwise(),
			fillAmount: image.getFillAmount(),
		};
	}
	if (
		child.propertyType === PropertyType.G_TEXT_FIELD ||
		child.propertyType === PropertyType.G_RICH_TEXT_FIELD ||
		child.propertyType === PropertyType.G_TEXT_INPUT
	) {
		const text = child as ReturnType<Document['createGTextField']>;
		const textProperties = {
			text: text.getText(),
			font: text.getFont(),
			fontSize: text.getFontSize(),
			color: text.getColor(),
			align: text.getAlign(),
			vAlign: text.getVAlign(),
			leading: text.getLeading(),
			letterSpacing: text.getLetterSpacing(),
			autoSize: text.getAutoSize(),
			singleLine: text.getSingleLine(),
			autoClearText: text.getAutoClearText(),
			templateVarsEnabled: text.getTemplateVarsEnabled(),
			faceDilate: text.getFaceDilate(),
			outlineSoftness: text.getOutlineSoftness(),
			underlaySoftness: text.getUnderlaySoftness(),
			ubbEnabled: text.getUbbEnabled(),
			underline: text.getUnderline(),
			italic: text.getItalic(),
			bold: text.getBold(),
			strikethrough: text.getStrikethrough(),
			strokeColor: text.getStrokeColor(),
			strokeSize: text.getStrokeSize(),
			shadowColor: text.getShadowColor(),
			shadowOffset: text.getShadowOffset(),
		};
		const plainTextProperties = {
			...textProperties,
			demoText: text.getDemoText(),
		};
		const base = {
			...liftDisplayNodeBase(text),
			group: text.getGroup(),
		};
		if (child.propertyType === PropertyType.G_RICH_TEXT_FIELD) {
			return { kind: 'richText', ...base, ...textProperties } satisfies UamRichTextNode;
		}
		if (child.propertyType === PropertyType.G_TEXT_INPUT) {
			const input = child as ReturnType<Document['createGTextInput']>;
			return {
				kind: 'textInput',
				...base,
				...plainTextProperties,
				promptText: input.getPromptText(),
				maxLength: input.getMaxLength(),
				restrict: input.getRestrict(),
				password: input.getPassword(),
				keyboardType: input.getKeyboardType(),
			} satisfies UamTextInputNode;
		}
		return { kind: 'text', ...base, ...plainTextProperties } satisfies UamTextNode;
	}
	if (child.propertyType === PropertyType.G_COMPONENT) {
		const component = child as ReturnType<Document['createGComponent']>;
		const instanceProperties = liftComponentInstanceProperties(component);
		const propertyOverrides = component.getPropertyOverrides();
		return {
			kind: 'component',
			...liftDisplayNodeBase(component),
			group: component.getGroup(),
			resource: { packageId: component.getPackageId() || undefined, resourceId: component.getSrc() },
			...(component.getControllerOverrides() ? { controllerOverrides: component.getControllerOverrides() } : {}),
			...(component.getPageController() ? { pageController: component.getPageController() } : {}),
			...(component.getFileName() ? { fileName: component.getFileName() } : {}),
			...(propertyOverrides.length > 0 ? { propertyOverrides } : {}),
			...(instanceProperties ? { instanceProperties } : {}),
		};
	}
	if (child.propertyType === PropertyType.G_LIST || child.propertyType === PropertyType.G_TREE) {
		const list = child as ReturnType<Document['createGList']>;
		const base = {
			...liftDisplayNodeBase(list),
			group: list.getGroup(),
			layout: list.getLayout(),
			align: list.getAlign(),
			vAlign: list.getVAlign(),
			lineGap: list.getLineGap(),
			columnGap: list.getColumnGap(),
			lineCount: list.getLineCount(),
			columnCount: list.getColumnCount(),
			selectionMode: list.getSelectionMode(),
			defaultItem: list.getDefaultItem(),
			autoResizeItem: list.getAutoResizeItem(),
			childrenRenderOrder: list.getChildrenRenderOrder(),
			apexIndex: list.getApexIndex(),
			src: list.getSrc(),
			overflow: list.getOverflow(),
			scrollType: list.getScrollType(),
			scrollBarDisplay: list.getScrollBarDisplay(),
			scrollBarFlags: list.getScrollBarFlags(),
			scrollBarMargin: liftEdgeInsets(list.getScrollBarMargin()),
			vtScrollBarRes: list.getVtScrollBarRes(),
			hzScrollBarRes: list.getHzScrollBarRes(),
			headerRes: list.getHeaderRes(),
			footerRes: list.getFooterRes(),
			margin: liftEdgeInsets(list.getMargin()),
			clipSoftness: list.getClipSoftness(),
			scrollItemToViewOnClick: list.getScrollItemToViewOnClick(),
			foldInvisibleItems: list.getFoldInvisibleItems(),
			autoClearItems: list.getAutoClearItems(),
			listItems: cloneListItems(list.getListItems()),
			pageController: list.getPageController(),
			controllerOverrides: list.getControllerOverrides(),
			selectionController: list.getSelectionController(),
		};
		if (child.propertyType === PropertyType.G_TREE) {
			const tree = child as ReturnType<Document['createGTree']>;
			return {
				kind: 'tree',
				...base,
				treeView: tree.getTreeView(),
				indent: tree.getIndent(),
				clickToExpand: tree.getClickToExpand(),
			};
		}
		return { kind: 'list', ...base };
	}
	if (child.propertyType === PropertyType.G_GRAPH) {
		const graph = child as ReturnType<Document['createGGraph']>;
		return {
			kind: 'graph',
			...liftDisplayNodeBase(graph),
			pivot: { x: graph.getPivotX(), y: graph.getPivotY() },
			pivotAsAnchor: graph.getPivotAsAnchor(),
			group: graph.getGroup(),
			graphType: graph.getGraphType(),
			lineSize: graph.getLineSize(),
			lineColor: graph.getLineColor(),
			fillColor: graph.getFillColor(),
			cornerRadius: graph.getCornerRadius(),
			points: graph.getPoints(),
			sides: graph.getSides(),
			startAngle: graph.getStartAngle(),
			distances: graph.getDistances(),
		};
	}
	if (child.propertyType === PropertyType.G_GROUP) {
		const group = child as ReturnType<Document['createGGroup']>;
		return {
			kind: 'group',
			...liftDisplayNodeBase(group),
			group: group.getGroup(),
			layout: group.getLayout(),
			lineGap: group.getLineGap(),
			columnGap: group.getColumnGap(),
			advanced: group.getAdvanced(),
			excludeInvisibles: group.getExcludeInvisibles(),
			autoSizeDisabled: group.getAutoSizeDisabled(),
			mainGridIndex: group.getMainGridIndex(),
		};
	}
	if (child.propertyType === PropertyType.G_LOADER) {
		const loader = child as ReturnType<Document['createGLoader']>;
		return {
			kind: 'loader',
			...liftDisplayNodeBase(loader),
			group: loader.getGroup(),
			pivot: { x: loader.getPivotX(), y: loader.getPivotY() },
			url: loader.getUrl(),
			fill: loader.getFill(),
			shrinkOnly: loader.getShrinkOnly(),
			autoSize: loader.getAutoSize(),
			useResize: loader.getUseResize(),
			showErrorSign: loader.getShowErrorSign(),
			align: loader.getAlign(),
			vAlign: loader.getVAlign(),
			frame: loader.getFrame(),
			playing: loader.getPlaying(),
			color: loader.getColor(),
			fillMethod: loader.getFillMethod(),
			fillOrigin: loader.getFillOrigin(),
			fillClockwise: loader.getFillClockwise(),
			fillAmount: loader.getFillAmount(),
			clearOnPublish: loader.getClearOnPublish(),
		};
	}
	if (child.propertyType === PropertyType.G_LOADER_3D) {
		const loader = child as ReturnType<Document['createGLoader3D']>;
		return {
			kind: 'loader3D',
			...liftDisplayNodeBase(loader),
			group: loader.getGroup(),
			url: loader.getUrl(),
			fill: loader.getFill(),
			shrinkOnly: loader.getShrinkOnly(),
			autoSize: loader.getAutoSize(),
			align: loader.getAlign(),
			vAlign: loader.getVAlign(),
			animationName: loader.getAnimationName(),
			skinName: loader.getSkinName(),
			playing: loader.getPlaying(),
			frame: loader.getFrame(),
			loop: loader.getLoop(),
			color: loader.getColor(),
			clearOnPublish: loader.getClearOnPublish(),
		};
	}
	if (child.propertyType === PropertyType.G_BUTTON) {
		const button = child as ReturnType<Document['createGButton']>;
		return {
			kind: 'button',
			controller: button.getController(),
			page: button.getPage(),
			checked: button.getChecked(),
			...liftTitleControlBase(button),
			selectedTitle: button.getSelectedTitle(),
			selectedIcon: button.getSelectedIcon(),
			mode: button.getMode(),
			downEffect: button.getDownEffect(),
			downEffectValue: button.getDownEffectValue(),
		} satisfies UamButtonNode;
	}
	if (child.propertyType === PropertyType.G_LABEL) {
		const label = child as ReturnType<Document['createGLabel']>;
		return {
			kind: 'label',
			inputSettings: label.getInstanceLabelInputSettings(),
			...liftTitleControlBase(label),
		} satisfies UamLabelNode;
	}
	if (child.propertyType === PropertyType.G_COMBO_BOX) {
		const comboBox = child as ReturnType<Document['createGComboBox']>;
		return {
			kind: 'comboBox',
			...liftTitleControlBase(comboBox),
			items: comboBox.getItems(),
			icons: comboBox.getIcons(),
			values: comboBox.getValues(),
			selectedIndex: comboBox.getSelectedIndex(),
			visibleItemCount: comboBox.getVisibleItemCount(),
			popupDirection: comboBox.getPopupDirection(),
			...(comboBox.getSelectionController() ? { selectionController: comboBox.getSelectionController() } : {}),
		} satisfies UamComboBoxNode;
	}
	if (child.propertyType === PropertyType.G_PROGRESS_BAR) {
		const progressBar = child as ReturnType<Document['createGProgressBar']>;
		return {
			kind: 'progressBar',
			...liftComponentDerivedControlBase(progressBar),
			titleType: progressBar.getTitleType(),
			min: progressBar.getMin(),
			max: progressBar.getMax(),
			value: progressBar.getValue(),
			reverse: progressBar.getReverse(),
			sound: progressBar.getSound(),
			soundVolumeScale: progressBar.getSoundVolumeScale(),
		} satisfies UamProgressBarNode;
	}
	if (child.propertyType === PropertyType.G_SLIDER) {
		const slider = child as ReturnType<Document['createGSlider']>;
		return {
			kind: 'slider',
			...liftComponentDerivedControlBase(slider),
			titleType: slider.getTitleType(),
			min: slider.getMin(),
			max: slider.getMax(),
			value: slider.getValue(),
			wholeNumbers: slider.getWholeNumbers(),
		} satisfies UamSliderNode;
	}
	if (child.propertyType === PropertyType.G_SCROLL_BAR) {
		const scrollBar = child as ReturnType<Document['createGScrollBar']>;
		return {
			kind: 'scrollBar',
			...liftComponentDerivedControlBase(scrollBar),
			fixedGripSize: scrollBar.getFixedGripSize(),
		} satisfies UamScrollBarNode;
	}
	if (child.propertyType === PropertyType.G_MOVIE_CLIP) {
		const movieClip = child as ReturnType<Document['createGMovieClip']>;
		return {
			kind: 'movieClip',
			...liftDisplayNodeBase(movieClip),
			group: movieClip.getGroup(),
			resource: { packageId: movieClip.getPackageId() || undefined, resourceId: movieClip.getSrc() },
			fileName: movieClip.getFileName(),
			playing: movieClip.getPlaying(),
			frame: movieClip.getFrame(),
			color: movieClip.getColor(),
		} satisfies UamMovieClipNode;
	}

	throw new Error(`UAM lift does not support display node type "${child.propertyType}" in Gate A.`);
}

function liftComponentInstanceProperties(
	component: ReturnType<Document['createGComponent']>,
): UamComponentInstanceProperties | undefined {
	switch (component.getInstanceExtType()) {
		case 'Button':
			return {
				extensionType: 'Button',
				title: component.getInstanceTitle(),
				selectedTitle: component.getInstanceSelectedTitle(),
				icon: component.getInstanceIcon(),
				selectedIcon: component.getInstanceSelectedIcon(),
				titleColor: component.getInstanceTitleColor(),
				titleFontSize: component.getInstanceTitleFontSize(),
				controller: component.getInstanceController(),
				page: component.getInstancePage(),
				checked: component.getInstanceChecked(),
				sound: component.getInstanceSound(),
				soundVolumeScale: component.getInstanceSoundVolumeScale(),
			};
		case 'Label':
			return {
				extensionType: 'Label',
				title: component.getInstanceTitle(),
				icon: component.getInstanceIcon(),
				titleColor: component.getInstanceTitleColor(),
				titleFontSize: component.getInstanceTitleFontSize(),
				inputSettings: component.getInstanceLabelInputSettings(),
				sound: component.getInstanceSound(),
				soundVolumeScale: component.getInstanceSoundVolumeScale(),
			};
		case 'ComboBox':
			return {
				extensionType: 'ComboBox',
				title: component.getInstanceTitle(),
				icon: component.getInstanceIcon(),
				titleColor: component.getInstanceTitleColor(),
				popupDirection: component.getInstancePopupDirection(),
				sound: component.getInstanceSound(),
				soundVolumeScale: component.getInstanceSoundVolumeScale(),
				visibleItemCount: component.getInstanceVisibleItemCount(),
				selectionController: component.getInstanceSelectionController(),
				autoClearItems: component.getInstanceAutoClearItems(),
				items: component.getInstanceComboItems().map((item) => ({ ...item })),
			};
		case 'ProgressBar':
			return {
				extensionType: 'ProgressBar',
				value: component.getInstanceValue(),
				max: component.getInstanceMax(),
				min: component.getInstanceMin(),
				sound: component.getInstanceSound(),
				soundVolumeScale: component.getInstanceSoundVolumeScale(),
			};
		case 'Slider':
			return {
				extensionType: 'Slider',
				value: component.getInstanceValue(),
				max: component.getInstanceMax(),
				min: component.getInstanceMin(),
			};
		case 'ScrollBar':
			return { extensionType: 'ScrollBar' };
		default:
			return undefined;
	}
}

function liftControllers(component: ReturnType<Document['createComponent']>): UamControllerModel[] {
	return component.listControllers().map((controller) => ({
		name: controller.getName(),
		selectedIndex: controller.getSelectedIndex(),
		autoRadioGroupDepth: controller.getAutoRadioGroupDepth(),
		alias: controller.getAlias(),
		exported: controller.getExported(),
		homePageType: controller.getHomePageType(),
		homePage: controller.getHomePage(),
		pages: controller.listPages().map((page) => ({
			id: page.getId(),
			name: page.getName(),
			remark: page.getRemark(),
		})),
		actions: controller.listActions().map((action) => ({
			name: action.getName(),
			actionType: action.getActionType(),
			fromPageIds: action.getFromPage(),
			toPageIds: action.getToPage(),
			transitionName: action.getTransitionName(),
			playTimes: action.getPlayTimes(),
			delay: action.getDelay(),
			stopOnExit: action.getStopOnExit(),
			targetNodeId: action.getObjectId(),
			controllerName: action.getControllerName(),
			targetPage: action.getTargetPage(),
		})),
	}));
}

function liftTransitions(component: ReturnType<Document['createComponent']>): UamComponentModel['transitions'] {
	return component.listTransitions().map((transition) => ({
		name: transition.getName(),
		autoPlay: transition.getAutoPlay(),
		autoPlayTimes: transition.getAutoPlayTimes(),
		autoPlayDelay: transition.getAutoPlayDelay(),
		options: transition.getOptions(),
		fps: transition.getFps(),
		items: transition.listItems().map((item) => ({
			name: item.getName(),
			time: item.getTime(),
			actionType: item.getActionType(),
			targetNodeId: item.getTargetId(),
			tween: item.getTween(),
			duration: item.getDuration(),
			startValue: item.getStartValue(),
			endValue: item.getEndValue(),
			easeType: item.getEaseType(),
			repeat: item.getRepeat(),
			yoyo: item.getYoyo(),
			label: item.getLabel(),
			endLabel: item.getEndLabel(),
			path: item.getPath(),
			customEasePath: item.getCustomEasePath(),
		})),
	}));
}

function liftComponentResource(resource: ReturnType<Document['createComponent']>): UamComponentResource {
	return {
		kind: 'component',
		id: resource.getId(),
		name: resource.getName(),
		path: resource.getPath(),
		exported: resource.getExported(),
		favorite: resource.getFavorite(),
		branch: resource.getBranch(),
		branchItemIds: resource.getBranchItemIds(),
		component: {
			size: { width: resource.getWidth(), height: resource.getHeight() },
			properties: liftComponentProperties(resource),
			customData: resource.getCustomData(),
			...(resource.getRelations().length > 0 ? { relations: liftRelations(resource.getRelations()) } : {}),
			displayList: resource.listChildren().map((child) => liftDisplayNode(child)),
			controllers: liftControllers(resource),
			transitions: liftTransitions(resource),
		},
	};
}

function liftComponentProperties(resource: ReturnType<Document['createComponent']>): UamComponentProperties {
	return {
		minSize: { width: resource.getMinWidth(), height: resource.getMinHeight() },
		maxSize: { width: resource.getMaxWidth(), height: resource.getMaxHeight() },
		pivot: { x: resource.getPivotX(), y: resource.getPivotY() },
		pivotAsAnchor: resource.getPivotAsAnchor(),
		overflow: resource.getOverflow(),
		margin: resource.getMargin(),
		clipSoftness: resource.getClipSoftness(),
		hitTest: resource.getHitTest(),
		mask: resource.getMask(),
		reversedMask: resource.getReversedMask(),
		scrollType: resource.getScrollType(),
		scrollBarDisplay: resource.getScrollBarDisplay(),
		scrollBarFlags: resource.getScrollBarFlags(),
		scrollBarMargin: resource.getScrollBarMargin(),
		vtScrollBarRes: resource.getVtScrollBarRes(),
		hzScrollBarRes: resource.getHzScrollBarRes(),
		headerRes: resource.getHeaderRes(),
		footerRes: resource.getFooterRes(),
		bgColor: resource.getBgColor(),
		bgColorEnabled: resource.getBgColorEnabled(),
		designImageAlpha: resource.getDesignImageAlpha(),
		designImageLayer: resource.getDesignImageLayer(),
		designImageOffset: {
			x: resource.getDesignImageOffsetX(),
			y: resource.getDesignImageOffsetY(),
		},
		designImage: resource.getDesignImage(),
		designImageForTest: resource.getDesignImageForTest(),
		pageController: resource.getPageController(),
		showSound: resource.getAddedToStageSound(),
		hideSound: resource.getRemovedFromStageSound(),
		idNum: resource.getIdNum(),
		initName: resource.getInitName(),
		remark: resource.getRemark(),
		customExtensionId: resource.getCustomExtensionId(),
		extensionType: resource.getExtensionType(),
		opaque: resource.getOpaque(),
		buttonMode: resource.getButtonMode(),
		sound: resource.getSound(),
		soundVolumeScale: resource.getSoundVolumeScale(),
		downEffect: resource.getDownEffect(),
		downEffectValue: resource.getDownEffectValue(),
		dropdown: resource.getDropdown(),
		promptText: resource.getPromptText(),
		selectionController: resource.getSelectionController(),
		titleType: resource.getTitleType(),
		reverse: resource.getReverse(),
		wholeNumbers: resource.getWholeNumbers(),
		changeOnClick: resource.getChangeOnClick(),
		fixedGripSize: resource.getFixedGripSize(),
		autoClearItems: resource.getAutoClearItems(),
		customProperties: resource.getCustomProperties(),
	};
}

export function liftDocumentToUamProject(doc: Document): UamProject {
	const root = doc.getRoot();
	return {
		projectId: root.getProjectId(),
		projectType: root.getProjectType(),
		version: root.getVersion(),
		branches: root.listBranches(),
		settings: cloneSettings(root.getSettings()),
		packages: root.listPackages().map((pkg) => {
			const sourceAtlasSettings = pkg.getSourceAtlasSettings();
			return {
				id: pkg.getId(),
				name: pkg.getName(),
				compressPNG: pkg.getCompressPNG(),
				jpegQuality: pkg.getJpegQuality(),
				branchNames: pkg.listBranchNames(),
				folders: pkg.listResourceFolders(),
				publish: {
					name: pkg.getPublishName(),
					path: pkg.getPublishPath(),
					branchPath: pkg.getPublishBranchPath(),
					packageCount: pkg.getPublishPackageCount(),
					genCode: pkg.getGenCode(),
					codePath: pkg.getCodePath(),
					useGlobalAtlasSettings: sourceAtlasSettings.useGlobal,
					maxAtlasSize: sourceAtlasSettings.maxSize,
					sizeOption: sourceAtlasSettings.sizeOption,
					forceSquare: sourceAtlasSettings.forceSquare,
					allowRotation: sourceAtlasSettings.allowRotation,
					paging: sourceAtlasSettings.paging,
					extractAlpha: sourceAtlasSettings.extractAlpha,
					maxAtlasIndex: sourceAtlasSettings.maxIndex,
					atlases: sourceAtlasSettings.atlases,
					excludedResourceIds: sourceAtlasSettings.excludedResourceIds,
				},
				resources: pkg.listResources().map((resource) => {
					if (resource.propertyType === 'Component') {
						return liftComponentResource(resource as ReturnType<Document['createComponent']>);
					}
					return liftAssetResource(resource as LiftableAssetResource);
				}),
			};
		}),
	};
}
