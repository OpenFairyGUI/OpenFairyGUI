import { encodeJta, type MovieFrame, type MovieClipResource } from '@openfairygui/core';

export function serializeMovieClip(
	resource: MovieClipResource,
	frames: MovieFrame[],
	textures: Uint8Array[],
): Uint8Array {
	return encodeJta({
		boundsWidth: resource.getWidth() ?? 0,
		boundsHeight: resource.getHeight() ?? 0,
		intervalMs: resource.getInterval() ?? 0,
		repeatDelayMs: resource.getRepeatDelay() ?? 0,
		swing: Boolean(resource.getSwing()),
		textures,
		frames: frames.map((frame, index) => ({
			addDelayMs: frame.getAddDelay(),
			rectX: frame.getRectX(),
			rectY: frame.getRectY(),
			rectWidth: frame.getRectWidth(),
			rectHeight: frame.getRectHeight(),
			textureIndex: textures[index]?.byteLength === 0 ? -1 : index,
		})),
	});
}
