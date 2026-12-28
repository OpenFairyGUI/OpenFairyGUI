import { type UamAssetResource, type UamProject, UAM_SUPPORTED_TRANSACTION_SCOPE } from '../model.js';
import {
	browserRasterValidationRequired,
	probeRasterImage,
	rasterImageFormatFromFileName,
} from '../../utils/image-info.js';
import { deriveMovieClipModelFromJta } from '../../utils/jta-parser.js';
import { isBinaryFnt, parseFntSource } from '../../utils/fnt-parser.js';
import { createDefaultUamImageResourceProperties } from '../normalize.js';
import { applyImageResourcePropsUpdate } from '../property-updates.js';
import { isValidUamImageResourceProperties, isValidUamMovieClipResourceProperties } from '../validate.js';
import type {
	UamPackageSelector,
	UamResourceSelector,
	UamTransactionOperation,
	UamTransactionSupportIssue,
} from '../transaction-contracts.js';
import {
	findPackageSpec,
	findResourceSpec,
	findProjectedResource,
	renamedResourceFileName,
} from '../transaction-shared.js';
import { pushSupportIssue, validateTouchedResourceKind } from './support.js';
import { isCanonicalAtlasAssignment, resourceFolderMaxAtlasIndexAt } from './resource-folders.js';
import { hasXmlFileExtension, isSafeResourceFileName, isSafeResourcePath, describeValue } from './values.js';

const FONT_RENDER_MODES = new Set<string>(['', 'smooth', 'smooth_hinted', 'raster_hinted', 'sdfaa']);
const EXTERNAL_FONT_FILE_PATTERN = /\.(?:ttf|ttc|otf)$/i;
const IMAGE_RESOURCE_PATCH_KEYS = new Set<string>([
	'textureSetMode',
	'qualityOption',
	'quality',
	'smoothing',
	'duplicatePadding',
	'disableTrim',
	'scaleOption',
	'scale9Grid',
	'tileGridIndice',
]);

export function primaryResourceFileName(resource: UamAssetResource): string {
	return (
		('fileName' in resource ? resource.fileName : undefined) ??
		('file' in resource ? resource.file : undefined) ??
		''
	);
}

function validateAssetSourceBytes(
	project: UamProject,
	operations: UamTransactionOperation[],
	operationIndex: number,
	selector: UamResourceSelector,
	path: string,
	issues: UamTransactionSupportIssue[],
	operationKind: UamTransactionOperation['kind'],
): void {
	const resource = findProjectedResource(project, operations, operationIndex, selector);
	if (!resource || resource.kind === 'component') return;
	if (resource.sourceBytes instanceof Uint8Array) return;
	pushSupportIssue(
		issues,
		'unavailable_resource_source_bytes',
		path,
		`Resource "${selector.packageId}/${selector.resourceId}" has no hydrated primary source bytes.`,
		{ operationKind, resourceKind: resource.kind },
	);
}

function validateBinaryResourceTarget(
	project: UamProject,
	operations: UamTransactionOperation[],
	operationIndex: number,
	selector: UamResourceSelector,
	path: string,
	issues: UamTransactionSupportIssue[],
	operationKind: UamTransactionOperation['kind'],
): void {
	const resource = findProjectedResource(project, operations, operationIndex, selector);
	if (!resource || resource.kind !== 'component') return;
	pushSupportIssue(
		issues,
		'unsupported_resource_mutation',
		path,
		`${operationKind} only supports binary package resources, not components.`,
		{ operationKind, resourceKind: resource.kind },
	);
}

export function validateAssetResourcePayload(
	project: UamProject,
	operations: UamTransactionOperation[],
	operationIndex: number,
	selector: UamPackageSelector,
	resource: UamAssetResource,
	path: string,
	issues: UamTransactionSupportIssue[],
	operationKind: UamTransactionOperation['kind'],
): void {
	const pkg = findPackageSpec(project, selector.packageId);
	if (!pkg) return;
	if (!UAM_SUPPORTED_TRANSACTION_SCOPE.resourceKinds.includes(resource.kind as never)) {
		pushSupportIssue(
			issues,
			'unsupported_resource_kind',
			`${path}.resource.kind`,
			`Unsupported resource kind "${describeValue(resource.kind)}".`,
			{ operationKind, resourceKind: resource.kind },
		);
	}
	if (typeof resource.id !== 'string' || !resource.id) {
		pushSupportIssue(
			issues,
			'invalid_resource_payload',
			`${path}.resource.id`,
			'Added binary resource id must be a non-empty string.',
			{ operationKind, resourceKind: resource.kind },
		);
	} else if (
		findProjectedResource(project, operations, operationIndex, {
			packageId: selector.packageId,
			resourceId: resource.id,
		})
	) {
		pushSupportIssue(
			issues,
			'duplicate_resource_id',
			`${path}.resource.id`,
			`Resource id "${describeValue(resource.id)}" already exists in package "${describeValue(selector.packageId)}".`,
			{ operationKind, resourceKind: resource.kind },
		);
	}
	const fileName = primaryResourceFileName(resource);
	if (!isSafeResourceFileName(fileName)) {
		pushSupportIssue(
			issues,
			'invalid_resource_payload',
			`${path}.resource`,
			'Added binary resource must define a safe primary file name.',
			{ operationKind, resourceKind: resource.kind },
		);
	}
	if (!isSafeResourcePath(resource.path)) {
		pushSupportIssue(
			issues,
			'invalid_resource_path',
			`${path}.resource.path`,
			'Added binary resource path must not contain traversal segments.',
			{ operationKind, resourceKind: resource.kind },
		);
	}
	if (resource.branch && !project.branches.includes(resource.branch)) {
		pushSupportIssue(
			issues,
			'invalid_branch_selector',
			`${path}.resource.branch`,
			`Branch "${describeValue(resource.branch)}" is not defined by the project.`,
			{ operationKind, resourceKind: resource.kind },
		);
	}
	if (!(resource.sourceBytes instanceof Uint8Array)) {
		pushSupportIssue(
			issues,
			'unavailable_resource_source_bytes',
			`${path}.resource.sourceBytes`,
			'Added binary resource must provide primary source bytes.',
			{ operationKind, resourceKind: resource.kind },
		);
	} else if (resource.kind === 'movieClip') {
		try {
			deriveMovieClipModelFromJta(resource.sourceBytes);
		} catch (error) {
			pushSupportIssue(
				issues,
				'invalid_movie_clip_jta',
				`${path}.resource.sourceBytes`,
				error instanceof Error ? error.message : 'MovieClip source bytes are not a valid JTA file.',
				{ operationKind, resourceKind: resource.kind },
			);
		}
	}
	if (resource.kind === 'movieClip' && !isValidUamMovieClipResourceProperties(resource.movieClip)) {
		pushSupportIssue(
			issues,
			'invalid_resource_payload',
			`${path}.resource.movieClip`,
			'Added MovieClip resource must define a complete valid typed MovieClip snapshot.',
			{ operationKind, resourceKind: resource.kind },
		);
	}
	if (resource.sourcePath !== undefined) {
		pushSupportIssue(
			issues,
			'invalid_resource_payload',
			`${path}.resource.sourcePath`,
			'Added binary resources must not declare a previous sourcePath.',
			{ operationKind, resourceKind: resource.kind },
		);
	}
}

function projectedAssetFileName(
	project: UamProject,
	operations: UamTransactionOperation[],
	operationIndex: number,
	selector: UamResourceSelector,
): string {
	const resource = findResourceSpec(project, selector);
	let fileName = resource && resource.kind !== 'component' ? primaryResourceFileName(resource) : '';
	for (let index = 0; index < operationIndex; index += 1) {
		const operation = operations[index]!;
		if (operation.kind === 'addResource') {
			if (operation.selector.packageId === selector.packageId && operation.resource.id === selector.resourceId) {
				fileName = primaryResourceFileName(operation.resource);
			}
			continue;
		}
		if (
			!('selector' in operation) ||
			!('packageId' in operation.selector) ||
			operation.selector.packageId !== selector.packageId ||
			!('resourceId' in operation.selector) ||
			operation.selector.resourceId !== selector.resourceId
		)
			continue;
		if (operation.kind === 'removeResource') fileName = '';
		if (operation.kind === 'renameResource' && fileName) {
			fileName = renamedResourceFileName(fileName, operation.newName);
		}
		if (operation.kind === 'replaceResourceBytes' && operation.fileName !== undefined) {
			fileName = operation.fileName;
		}
	}
	return fileName;
}

function imageReplacementSurvives(
	operations: UamTransactionOperation[],
	operationIndex: number,
	selector: UamResourceSelector,
): boolean {
	for (let index = operationIndex + 1; index < operations.length; index += 1) {
		const operation = operations[index]!;
		if (operation.kind === 'addResource') {
			if (operation.selector.packageId === selector.packageId && operation.resource.id === selector.resourceId)
				return false;
			continue;
		}
		if (
			!('selector' in operation) ||
			!('packageId' in operation.selector) ||
			operation.selector.packageId !== selector.packageId ||
			!('resourceId' in operation.selector) ||
			operation.selector.resourceId !== selector.resourceId
		)
			continue;
		if (operation.kind === 'replaceResourceBytes' || operation.kind === 'removeResource') return false;
	}
	return true;
}

export function validateResourceOperation(
	project: UamProject,
	operations: UamTransactionOperation[],
	operationIndex: number,
	operation: Extract<
		UamTransactionOperation,
		{
			kind:
				| 'renameResource'
				| 'moveResource'
				| 'setResourceFavorite'
				| 'setResourceExported'
				| 'setImageResourceProps'
				| 'setMovieClipResourceProps'
				| 'setFontResourceProps'
				| 'setSkeletonResourceProps'
				| 'addResource'
				| 'replaceResourceBytes'
				| 'removeResource';
		}
	>,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
): void {
	switch (operation.kind) {
		case 'renameResource': {
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			validateAssetSourceBytes(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			if (!isSafeResourceFileName(operation.newName)) {
				pushSupportIssue(
					issues,
					'invalid_resource_name',
					`${operationPath}.newName`,
					'renameResource.newName must be a safe file or resource name.',
					{ operationKind: operation.kind },
				);
			} else {
				const target = findProjectedResource(project, operations, operationIndex, operation.selector);
				if (target?.kind === 'component' && hasXmlFileExtension(operation.newName)) {
					pushSupportIssue(
						issues,
						'invalid_resource_name',
						`${operationPath}.newName`,
						`Component logical name "${describeValue(operation.newName)}" must not end with ".xml" (".xml" is appended automatically on save).`,
						{ operationKind: operation.kind, resourceKind: 'component' },
					);
				}
			}
			break;
		}
		case 'moveResource':
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			validateAssetSourceBytes(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			if (!isSafeResourcePath(operation.toPath)) {
				pushSupportIssue(
					issues,
					'invalid_resource_path',
					`${operationPath}.toPath`,
					'moveResource.toPath must not be empty or contain traversal segments.',
					{ operationKind: operation.kind },
				);
			}
			break;
		case 'setResourceFavorite':
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			break;
		case 'setResourceExported':
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			break;
		case 'setImageResourceProps': {
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			const resource = findProjectedResource(project, operations, operationIndex, operation.selector);
			if (resource && resource.kind !== 'image') {
				pushSupportIssue(
					issues,
					'invalid_resource_selector',
					`${operationPath}.selector.resourceId`,
					'setImageResourceProps requires an image resource selector.',
					{ operationKind: operation.kind, resourceKind: resource.kind },
				);
			} else {
				const definedKeys =
					operation.props && typeof operation.props === 'object' && !Array.isArray(operation.props)
						? Object.entries(operation.props).filter(([, value]) => value !== undefined)
						: [];
				if (definedKeys.length === 0) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props`,
						'setImageResourceProps.props must specify at least one property.',
						{ operationKind: operation.kind, resourceKind: resource?.kind },
					);
				} else if (definedKeys.some(([key]) => !IMAGE_RESOURCE_PATCH_KEYS.has(key))) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props`,
						'setImageResourceProps.props contains an unsupported image property.',
						{ operationKind: operation.kind, resourceKind: resource?.kind },
					);
				} else {
					const base =
						resource?.kind === 'image' ? resource.image : createDefaultUamImageResourceProperties();
					const merged = applyImageResourcePropsUpdate(base, operation.props);
					if (!isValidUamImageResourceProperties(merged)) {
						pushSupportIssue(
							issues,
							'invalid_resource_payload',
							`${operationPath}.props`,
							'setImageResourceProps.props must produce a valid image property snapshot.',
							{ operationKind: operation.kind, resourceKind: resource?.kind },
						);
					}
				}
			}
			break;
		}
		case 'setMovieClipResourceProps': {
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			const resource = findProjectedResource(project, operations, operationIndex, operation.selector);
			if (resource && resource.kind !== 'movieClip') {
				pushSupportIssue(
					issues,
					'invalid_resource_selector',
					`${operationPath}.selector.resourceId`,
					'setMovieClipResourceProps requires a movieClip resource selector.',
					{ operationKind: operation.kind, resourceKind: resource.kind },
				);
				break;
			}
			if (Object.keys(operation.props).length === 0) {
				pushSupportIssue(
					issues,
					'invalid_resource_payload',
					`${operationPath}.props`,
					'setMovieClipResourceProps.props must specify at least one property.',
					{ operationKind: operation.kind, resourceKind: resource?.kind },
				);
				break;
			}
			if (operation.props.textureSetMode !== undefined) {
				const pkg = findPackageSpec(project, operation.selector.packageId);
				const maxAtlasIndex = pkg ? resourceFolderMaxAtlasIndexAt(pkg, operations, operationIndex) : 10;
				if (!isCanonicalAtlasAssignment(operation.props.textureSetMode, maxAtlasIndex)) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props.textureSetMode`,
						`MovieClip textureSetMode must be empty, "alone", "alone_npot", "alone_mof", or a canonical slot index from 0 to ${maxAtlasIndex}.`,
						{ operationKind: operation.kind, resourceKind: resource?.kind },
					);
				}
			}
			if (operation.props.smoothing !== undefined && typeof operation.props.smoothing !== 'boolean') {
				pushSupportIssue(
					issues,
					'invalid_resource_payload',
					`${operationPath}.props.smoothing`,
					'MovieClip smoothing must be boolean.',
					{ operationKind: operation.kind, resourceKind: resource?.kind },
				);
			}
			break;
		}
		case 'setFontResourceProps': {
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			const resource = findProjectedResource(project, operations, operationIndex, operation.selector);
			if (resource && resource.kind !== 'font') {
				pushSupportIssue(
					issues,
					'invalid_resource_selector',
					`${operationPath}.selector.resourceId`,
					'setFontResourceProps requires a font resource selector.',
					{ operationKind: operation.kind, resourceKind: resource.kind },
				);
				break;
			}
			if (Object.keys(operation.props).length === 0) {
				pushSupportIssue(
					issues,
					'invalid_resource_payload',
					`${operationPath}.props`,
					'setFontResourceProps.props must specify at least one property.',
					{ operationKind: operation.kind, resourceKind: resource?.kind },
				);
				break;
			}
			const effectiveFileName =
				projectedAssetFileName(project, operations, operationIndex, operation.selector) || resource?.name || '';
			const isExternalFont = EXTERNAL_FONT_FILE_PATTERN.test(effectiveFileName);
			if (operation.props.textureId !== undefined) {
				if (resource && isExternalFont) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props.textureId`,
						'Font textureId is only supported on bitmap fonts, not external TTF/TTC/OTF fonts.',
						{ operationKind: operation.kind, resourceKind: resource.kind },
					);
				} else if (typeof operation.props.textureId !== 'string') {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props.textureId`,
						'Font textureId must be a string.',
						{ operationKind: operation.kind, resourceKind: resource?.kind },
					);
				}
			}
			if (operation.props.renderMode !== undefined) {
				if (resource && !isExternalFont) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props.renderMode`,
						'Font renderMode is only supported on external TTF/TTC/OTF fonts.',
						{ operationKind: operation.kind, resourceKind: resource.kind },
					);
				} else if (
					typeof operation.props.renderMode !== 'string' ||
					!FONT_RENDER_MODES.has(operation.props.renderMode)
				) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props.renderMode`,
						'Font renderMode must be empty, "smooth", "smooth_hinted", "raster_hinted", or "sdfaa".',
						{ operationKind: operation.kind, resourceKind: resource?.kind },
					);
				}
			}
			if (operation.props.samplePointSize !== undefined) {
				if (resource && !isExternalFont) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props.samplePointSize`,
						'Font samplePointSize is only supported on external TTF/TTC/OTF fonts.',
						{ operationKind: operation.kind, resourceKind: resource.kind },
					);
				} else if (
					typeof operation.props.samplePointSize !== 'number' ||
					!Number.isInteger(operation.props.samplePointSize) ||
					operation.props.samplePointSize < 0
				) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props.samplePointSize`,
						'Font samplePointSize must be a non-negative integer.',
						{ operationKind: operation.kind, resourceKind: resource?.kind },
					);
				}
			}
			break;
		}
		case 'setSkeletonResourceProps': {
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			const resource = findProjectedResource(project, operations, operationIndex, operation.selector);
			if (resource && resource.kind !== 'spine' && resource.kind !== 'dragonBones') {
				pushSupportIssue(
					issues,
					'invalid_resource_selector',
					`${operationPath}.selector.resourceId`,
					'setSkeletonResourceProps requires a spine or dragonBones resource selector.',
					{ operationKind: operation.kind, resourceKind: resource.kind },
				);
				break;
			}
			const definedKeys = Object.entries(operation.props).filter(([, value]) => value !== undefined);
			if (definedKeys.length === 0) {
				pushSupportIssue(
					issues,
					'invalid_resource_payload',
					`${operationPath}.props`,
					'setSkeletonResourceProps.props must specify at least one property.',
					{ operationKind: operation.kind, resourceKind: resource?.kind },
				);
				break;
			}
			if (operation.props.dimensions !== undefined) {
				const dims = operation.props.dimensions;
				if (
					!dims ||
					typeof dims !== 'object' ||
					typeof dims.width !== 'number' ||
					!Number.isFinite(dims.width) ||
					dims.width < 0 ||
					typeof dims.height !== 'number' ||
					!Number.isFinite(dims.height) ||
					dims.height < 0
				) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.props.dimensions`,
						'Skeleton dimensions must contain finite non-negative width and height values.',
						{ operationKind: operation.kind, resourceKind: resource?.kind },
					);
				}
			}
			if (
				operation.props.anchorX !== undefined &&
				(typeof operation.props.anchorX !== 'number' || !Number.isFinite(operation.props.anchorX))
			) {
				pushSupportIssue(
					issues,
					'invalid_resource_payload',
					`${operationPath}.props.anchorX`,
					'Skeleton anchorX must be a finite number.',
					{ operationKind: operation.kind, resourceKind: resource?.kind },
				);
			}
			if (
				operation.props.anchorY !== undefined &&
				(typeof operation.props.anchorY !== 'number' || !Number.isFinite(operation.props.anchorY))
			) {
				pushSupportIssue(
					issues,
					'invalid_resource_payload',
					`${operationPath}.props.anchorY`,
					'Skeleton anchorY must be a finite number.',
					{ operationKind: operation.kind, resourceKind: resource?.kind },
				);
			}
			if (operation.props.requireIds !== undefined) {
				const seen = new Set<string>();
				for (const [reqIndex, reqId] of operation.props.requireIds.entries()) {
					if (typeof reqId !== 'string' || !reqId || seen.has(reqId)) {
						pushSupportIssue(
							issues,
							'invalid_resource_payload',
							`${operationPath}.props.requireIds[${reqIndex}]`,
							reqId
								? `Duplicate skeleton requireId "${describeValue(reqId)}".`
								: 'Skeleton requireIds entries must be non-empty strings.',
							{ operationKind: operation.kind, resourceKind: resource?.kind },
						);
					}
					seen.add(reqId);
				}
			}
			if (operation.props.atlasNames !== undefined) {
				const seen = new Set<string>();
				for (const [atlasIndex, atlasName] of operation.props.atlasNames.entries()) {
					if (typeof atlasName !== 'string' || !atlasName || seen.has(atlasName)) {
						pushSupportIssue(
							issues,
							'invalid_resource_payload',
							`${operationPath}.props.atlasNames[${atlasIndex}]`,
							atlasName
								? `Duplicate skeleton atlasName "${describeValue(atlasName)}".`
								: 'Skeleton atlasNames entries must be non-empty strings.',
							{ operationKind: operation.kind, resourceKind: resource?.kind },
						);
					}
					seen.add(atlasName);
				}
			}
			break;
		}
		case 'addResource':
			validateAssetResourcePayload(
				project,
				operations,
				operationIndex,
				operation.selector,
				operation.resource,
				operationPath,
				issues,
				operation.kind,
			);
			break;
		case 'replaceResourceBytes': {
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			validateBinaryResourceTarget(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			validateAssetSourceBytes(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			const resource = findProjectedResource(project, operations, operationIndex, operation.selector);
			if (operation.fileName !== undefined) {
				if (resource && resource.kind !== 'image') {
					pushSupportIssue(
						issues,
						'unsupported_resource_mutation',
						`${operationPath}.fileName`,
						'replaceResourceBytes.fileName is only supported for image resources.',
						{ operationKind: operation.kind, resourceKind: resource.kind },
					);
					break;
				}
				if (!isSafeResourceFileName(operation.fileName)) {
					pushSupportIssue(
						issues,
						'invalid_resource_name',
						`${operationPath}.fileName`,
						'replaceResourceBytes.fileName must be a safe resource file name.',
						{ operationKind: operation.kind, resourceKind: resource?.kind },
					);
					break;
				}
			}
			if (resource?.kind === 'movieClip') {
				try {
					deriveMovieClipModelFromJta(operation.sourceBytes);
				} catch (error) {
					pushSupportIssue(
						issues,
						'invalid_movie_clip_jta',
						`${operationPath}.sourceBytes`,
						error instanceof Error
							? error.message
							: 'MovieClip replacement bytes are not a valid JTA file.',
						{ operationKind: operation.kind, resourceKind: resource.kind },
					);
				}
				break;
			}
			if (resource?.kind === 'font') {
				const fontFileName =
					projectedAssetFileName(project, operations, operationIndex, operation.selector) || resource.name;
				if (!EXTERNAL_FONT_FILE_PATTERN.test(fontFileName) && isBinaryFnt(operation.sourceBytes)) {
					try {
						parseFntSource(operation.sourceBytes);
					} catch (error) {
						pushSupportIssue(
							issues,
							'invalid_resource_bytes',
							`${operationPath}.sourceBytes`,
							error instanceof Error
								? error.message
								: 'Bitmap font replacement bytes are not a valid .fnt file.',
							{ operationKind: operation.kind, resourceKind: resource.kind },
						);
					}
				}
				break;
			}
			if (resource?.kind !== 'image') break;
			const fileName =
				operation.fileName ?? projectedAssetFileName(project, operations, operationIndex, operation.selector);
			const expectedFormat = rasterImageFormatFromFileName(fileName);
			if (!expectedFormat) {
				pushSupportIssue(
					issues,
					'unsupported_resource_mutation',
					`${operationPath}.sourceBytes`,
					`replaceResourceBytes only supports PNG and JPEG image sources; "${describeValue(fileName)}" is unsupported.`,
					{ operationKind: operation.kind, resourceKind: resource.kind },
				);
				break;
			}
			if (browserRasterValidationRequired(operation.sourceBytes)) {
				pushSupportIssue(
					issues,
					'unsupported_resource_mutation',
					`${operationPath}.sourceBytes`,
					'Browser image replacement requires applyUamTransactionAsync so decoding does not block the main thread.',
					{ operationKind: operation.kind, resourceKind: resource.kind },
				);
				break;
			}
			const imageInfo = probeRasterImage(operation.sourceBytes);
			if (!imageInfo || imageInfo.format !== expectedFormat) {
				pushSupportIssue(
					issues,
					'invalid_resource_bytes',
					`${operationPath}.sourceBytes`,
					imageInfo
						? `Image replacement format "${describeValue(imageInfo.format)}" does not match source file "${describeValue(fileName)}".`
						: 'Image replacement bytes are not a structurally valid PNG or JPEG source.',
					{ operationKind: operation.kind, resourceKind: resource.kind },
				);
				break;
			}
			const finalResource = findProjectedResource(project, operations, operations.length, operation.selector);
			if (
				finalResource?.kind === 'image' &&
				imageReplacementSurvives(operations, operationIndex, operation.selector)
			) {
				const finalFileName = projectedAssetFileName(
					project,
					operations,
					operations.length,
					operation.selector,
				);
				if (finalFileName !== fileName) {
					const finalFormat = rasterImageFormatFromFileName(finalFileName);
					if (!finalFormat) {
						pushSupportIssue(
							issues,
							'unsupported_resource_mutation',
							`${operationPath}.sourceBytes`,
							`replaceResourceBytes only supports PNG and JPEG image sources; "${describeValue(finalFileName)}" is unsupported.`,
							{ operationKind: operation.kind, resourceKind: resource.kind },
						);
					} else if (imageInfo.format !== finalFormat) {
						pushSupportIssue(
							issues,
							'invalid_resource_bytes',
							`${operationPath}.sourceBytes`,
							`Image replacement format "${describeValue(imageInfo.format)}" does not match final source file "${describeValue(finalFileName)}".`,
							{ operationKind: operation.kind, resourceKind: resource.kind },
						);
					}
				}
			}
			break;
		}
		case 'removeResource':
			validateTouchedResourceKind(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			validateBinaryResourceTarget(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			validateAssetSourceBytes(
				project,
				operations,
				operationIndex,
				operation.selector,
				`${operationPath}.selector.resourceId`,
				issues,
				operation.kind,
			);
			break;
	}
}
