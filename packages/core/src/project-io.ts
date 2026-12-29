export type { FileSystem } from './io/file-system.js';
export type {
	ProjectBranchDirectory,
	ProjectComponentWriteSelector,
	ProjectImageWriteHints,
	ProjectIncrementalWritePlan,
	ProjectReadOptions,
	ProjectResourceFolder,
	ProjectSettingKey,
	ProjectSourceFile,
	ProjectWriteOptions,
} from './io/project-io-contracts.js';
export { ProjectReader } from './io/project-reader.js';
export { ProjectWriter } from './io/project-writer.js';

export {
	BinaryReader,
	decodeBinaryPackage,
	probeBinaryPackageHeader,
	type BinaryReadLimits,
	type BinaryReaderOptions,
	type ProbedBinaryPackageHeader,
} from './io/binary-reader.js';
export { BinaryWriter, type BinaryWriterOptions, type BinaryPackageEncodingContext } from './io/binary-writer.js';
export { ProjectIOError, BinaryFormatError } from './io/errors.js';
