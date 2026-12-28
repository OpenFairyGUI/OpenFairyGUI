/** Browser-safe audio binary header probe for WAV, MP3, and OGG payloads. */

export type AudioFormat = 'wav' | 'mp3' | 'ogg';

export interface AudioInfo {
	format: AudioFormat;
	sampleRate?: number;
	channels?: number;
	bitsPerSample?: number;
	durationMs?: number;
}

const MPEG_SAMPLE_RATES: Readonly<Record<number, readonly number[]>> = {
	// MPEG 1 (version bits = 3)
	3: [44100, 48000, 32000],
	// MPEG 2 (version bits = 2)
	2: [22050, 24000, 16000],
	// MPEG 2.5 (version bits = 0)
	0: [11025, 12000, 8000],
};

function matchesAscii(bytes: Uint8Array, offset: number, ascii: string): boolean {
	if (offset < 0 || offset + ascii.length > bytes.byteLength) return false;
	for (let index = 0; index < ascii.length; index += 1) {
		if (bytes[offset + index] !== ascii.charCodeAt(index)) return false;
	}
	return true;
}

function probeWav(bytes: Uint8Array): AudioInfo | null {
	if (bytes.byteLength < 12 || !matchesAscii(bytes, 0, 'RIFF') || !matchesAscii(bytes, 8, 'WAVE')) {
		return null;
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let channels: number | undefined;
	let sampleRate: number | undefined;
	let byteRate: number | undefined;
	let bitsPerSample: number | undefined;
	let dataSize: number | undefined;

	let offset = 12;
	while (offset + 8 <= bytes.byteLength) {
		const chunkSize = view.getUint32(offset + 4, true);
		const payloadStart = offset + 8;
		if (matchesAscii(bytes, offset, 'fmt ') && chunkSize >= 16 && payloadStart + 16 <= bytes.byteLength) {
			const ch = view.getUint16(payloadStart + 2, true);
			const rate = view.getUint32(payloadStart + 4, true);
			const br = view.getUint32(payloadStart + 8, true);
			const bps = view.getUint16(payloadStart + 14, true);
			if (ch > 0 && rate > 0) {
				channels = ch;
				sampleRate = rate;
				byteRate = br;
				if (bps > 0) bitsPerSample = bps;
			}
		} else if (matchesAscii(bytes, offset, 'data')) {
			dataSize = Math.min(chunkSize, Math.max(0, bytes.byteLength - payloadStart));
		}
		if (channels !== undefined && dataSize !== undefined) break;
		const paddedSize = chunkSize + (chunkSize & 1);
		const nextOffset = payloadStart + paddedSize;
		if (nextOffset <= offset || nextOffset > bytes.byteLength) break;
		offset = nextOffset;
	}

	if (channels === undefined || sampleRate === undefined) return null;
	const effectiveByteRate =
		byteRate && byteRate > 0
			? byteRate
			: bitsPerSample && bitsPerSample > 0
				? (sampleRate * channels * bitsPerSample) / 8
				: 0;
	const durationMs =
		dataSize !== undefined && effectiveByteRate > 0 ? Math.round((dataSize / effectiveByteRate) * 1000) : undefined;
	return {
		format: 'wav',
		sampleRate,
		channels,
		...(bitsPerSample !== undefined ? { bitsPerSample } : {}),
		...(durationMs !== undefined ? { durationMs } : {}),
	};
}

function probeOgg(bytes: Uint8Array): AudioInfo | null {
	if (bytes.byteLength < 27 || !matchesAscii(bytes, 0, 'OggS') || bytes[4] !== 0) {
		return null;
	}
	const segmentCount = bytes[26]!;
	const payloadStart = 27 + segmentCount;
	if (payloadStart > bytes.byteLength) return null;

	let channels: number | undefined;
	let sampleRate: number | undefined;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	// Vorbis identification header: 0x01 + "vorbis" (30 bytes)
	if (
		payloadStart + 16 <= bytes.byteLength &&
		bytes[payloadStart] === 0x01 &&
		matchesAscii(bytes, payloadStart + 1, 'vorbis')
	) {
		const ch = bytes[payloadStart + 11]!;
		const rate = view.getUint32(payloadStart + 12, true);
		if (ch > 0) channels = ch;
		if (rate > 0) sampleRate = rate;
	} else if (payloadStart + 16 <= bytes.byteLength && matchesAscii(bytes, payloadStart, 'OpusHead')) {
		const ch = bytes[payloadStart + 9]!;
		if (ch > 0) channels = ch;
		sampleRate = 48000;
	}

	return {
		format: 'ogg',
		...(sampleRate !== undefined ? { sampleRate } : {}),
		...(channels !== undefined ? { channels } : {}),
	};
}

function parseMpegFrameHeader(bytes: Uint8Array, offset: number): { sampleRate: number; channels: number } | null {
	if (offset + 4 > bytes.byteLength) return null;
	const b0 = bytes[offset]!;
	const b1 = bytes[offset + 1]!;
	const b2 = bytes[offset + 2]!;
	const b3 = bytes[offset + 3]!;
	// 11-bit frame sync
	if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;
	const versionBits = (b1 >> 3) & 0x03;
	const layerBits = (b1 >> 1) & 0x03;
	const bitrateIndex = (b2 >> 4) & 0x0f;
	const sampleRateIndex = (b2 >> 2) & 0x03;
	const channelMode = (b3 >> 6) & 0x03;
	// Reject reserved version (1), reserved layer (0), bad bitrate (15), reserved sampleRate (3)
	if (versionBits === 1 || layerBits === 0 || bitrateIndex === 0x0f || sampleRateIndex === 0x03) {
		return null;
	}
	const sampleRate = MPEG_SAMPLE_RATES[versionBits]?.[sampleRateIndex];
	if (!sampleRate) return null;
	return {
		sampleRate,
		channels: channelMode === 3 ? 1 : 2,
	};
}

function probeMp3(bytes: Uint8Array): AudioInfo | null {
	if (bytes.byteLength < 4) return null;
	let offset = 0;
	let hasId3 = false;
	if (bytes.byteLength >= 10 && matchesAscii(bytes, 0, 'ID3')) {
		const major = bytes[3]!;
		const minor = bytes[4]!;
		const flags = bytes[5]!;
		const s0 = bytes[6]!;
		const s1 = bytes[7]!;
		const s2 = bytes[8]!;
		const s3 = bytes[9]!;
		if (major < 0xff && minor < 0xff && (s0 | s1 | s2 | s3) < 0x80) {
			hasId3 = true;
			const tagSize = (s0 << 21) | (s1 << 14) | (s2 << 7) | s3;
			offset = 10 + tagSize + ((flags & 0x10) !== 0 ? 10 : 0);
		}
	}

	// Skip zero padding after ID3 tag (or contiguous leading 0x00 bytes on raw MP3) up to 4 KiB
	// to locate the first MPEG audio frame header while failing fast on arbitrary non-zero bytes.
	const scanLimit = Math.min(bytes.byteLength - 4, offset + 4096);
	while (offset <= scanLimit) {
		const frame = parseMpegFrameHeader(bytes, offset);
		if (frame) {
			return {
				format: 'mp3',
				sampleRate: frame.sampleRate,
				channels: frame.channels,
			};
		}
		if (!hasId3 && bytes[offset] !== 0x00) break;
		offset += 1;
	}

	return hasId3 ? { format: 'mp3' } : null;
}

/**
 * Probes WAV, MP3, or OGG binary headers in pure memory without Node dependencies.
 * Returns `null` when the bytes do not match a recognized audio header.
 */
export function probeAudioBytes(bytes: Uint8Array): AudioInfo | null {
	if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return null;
	return probeWav(bytes) ?? probeOgg(bytes) ?? probeMp3(bytes);
}
