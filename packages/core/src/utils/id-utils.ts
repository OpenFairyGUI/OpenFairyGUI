/**
 * Generates an 8-character alphanumeric ID compatible with FairyGUI conventions.
 */
export function generateId(length = 8): string {
	const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
	let result = '';
	for (let i = 0; i < length; i++) {
		result += chars.charAt(Math.floor(Math.random() * chars.length));
	}
	return result;
}

/**
 * Parses a FairyGUI URL: `ui://[packageId][resourceId]`.
 */
export function parseURL(url: string): { packageId: string; resourceId: string } | null {
	if (!url.startsWith('ui://')) return null;
	const body = url.substring(5);
	if (body.length < 8) return null;
	return {
		packageId: body.substring(0, 8),
		resourceId: body.substring(8),
	};
}

/**
 * Parsed form of a FairyGUI `ui://` URL, supporting both named (`ui://Package/Resource`)
 * and compact (`ui://<packageId><resourceId>`) references.
 */
export type ParsedUiUrl =
	| { kind: 'named'; packageKey: string; resourceKey: string }
	| { kind: 'compact'; body: string };

const UI_URL_EXTRACT_PATTERN = /ui:\/\/[^\s"'<>()[\]{}]+/giu;

/**
 * Parses a `ui://` URL into either a named (`packageKey/resourceKey`) or compact (`body`) reference.
 */
export function parseUiUrl(url: string): ParsedUiUrl | null {
	if (!url.startsWith('ui://')) return null;
	const body = url.slice(5);
	if (!body) return null;
	const slashIndex = body.indexOf('/');
	if (slashIndex >= 0) {
		const packageKey = body.slice(0, slashIndex);
		const resourceKey = body.slice(slashIndex + 1);
		if (!packageKey || !resourceKey) return null;
		return { kind: 'named', packageKey, resourceKey };
	}
	return { kind: 'compact', body };
}

/**
 * Extracts all `ui://` URLs embedded in arbitrary text (such as BBCode or rich text).
 */
export function extractUiUrls(text: string): string[] {
	if (!text || !text.includes('ui://')) return [];
	return [...text.matchAll(UI_URL_EXTRACT_PATTERN)].map((match) => match[0]);
}

/**
 * Builds a FairyGUI URL from package and resource IDs.
 */
export function buildURL(packageId: string, resourceId: string): string {
	return `ui://${packageId}${resourceId}`;
}
