export { Logger, Verbosity, type ILogger } from './logger.js';
export { generateId, parseURL, parseUiUrl, extractUiUrls, buildURL, type ParsedUiUrl } from './id-utils.js';
export {
	parseXML,
	parseXYString,
	parseSizeString,
	parseScale9GridString,
	parseControllerPages,
	parseMarginString,
	parseBool,
	parseFloat2,
	parseInt2,
	parseSidePair,
	ensureArray,
} from './xml-utils.js';
export {
	applyDerivedMovieClipModel,
	deriveMovieClipModel,
	deriveMovieClipModelFromJta,
	encodeJta,
	parseJta,
	type DerivedMovieClipFrame,
	type DerivedMovieClipModel,
	type EncodeJtaFrameInput,
	type EncodeJtaInput,
	type JtaDef,
	type JtaFrame,
	type JtaTexture,
} from './jta-parser.js';
export {
	deriveFontMetadata,
	deriveFontMetadataFromFnt,
	formatFnt,
	isBinaryFnt,
	parseFnt,
	parseFntBinary,
	parseFntSource,
	type DerivedFontMetadata,
	type FormatFntGlyphInput,
	type FormatFntInput,
	type ParsedFont,
	type ParsedFontGlyph,
} from './fnt-parser.js';
export {
	extractTranslationStrings,
	parseStringsXml,
	serializeStringsXml,
	type ExtractTranslationStringsOptions,
	type ParseStringsXmlResult,
	type SerializeStringsXmlOptions,
	type TranslationStringEntry,
	type TranslationStringField,
} from './translation.js';
export {
	parseDragonBonesTexJson,
	parseSpineAtlas,
	parseSpineJson,
	probeSpineSkelVersion,
	type ParsedDragonBonesSubTexture,
	type ParsedDragonBonesTexAtlas,
	type ParsedSpineAtlas,
	type ParsedSpineAtlasPage,
	type ParsedSpineAtlasRegion,
	type ParsedSpineSkeletonMetadata,
	type ProbedSpineSkelHeader,
} from './sidecar-parsers.js';
export {
	probeRasterImage,
	type RasterImageFormat,
	type RasterImageInfo,
} from './image-info.js';
export {
	probeAudioBytes,
	type AudioFormat,
	type AudioInfo,
} from './audio-info.js';
export { validateSafeSvgSource } from './svg-validation.js';
