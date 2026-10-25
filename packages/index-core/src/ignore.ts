/**
 * What the index refuses to read, and why each refusal exists.
 *
 * The list is deliberately short and closed. An ignore policy that tries to
 * interpret `.gitignore` is a parser, a set of edge cases, and a class of bug where
 * a file the user meant to exclude is read anyway — for a cache whose only job is
 * to make retrieval cheaper. What is here is the set of paths where reading is
 * *wrong* rather than merely wasteful:
 *
 *   vcs and dependency directories   tens of thousands of files nobody wrote
 *   secrets                          a cache that holds a private key is a leak
 *   binaries and media               not text, never searchable, often large
 *   oversized files                  a 40 MB generated bundle is not context
 *
 * Everything else is indexed, and the size cap does the rest of the bounding.
 */

/** Why a path is not indexed. */
export type IgnoreReason =
  | "vcs_directory"
  | "dependency_directory"
  | "build_output"
  | "codehaven_state"
  | "secret_file"
  | "binary_file"
  | "too_large"
  | "not_a_regular_file";

/** Directories never descended into, by name. */
const IGNORED_DIRECTORIES: ReadonlyMap<string, IgnoreReason> = new Map([
  [".git", "vcs_directory"],
  [".hg", "vcs_directory"],
  [".svn", "vcs_directory"],
  ["node_modules", "dependency_directory"],
  ["bower_components", "dependency_directory"],
  [".venv", "dependency_directory"],
  ["venv", "dependency_directory"],
  ["__pycache__", "dependency_directory"],
  ["vendor", "dependency_directory"],
  ["dist", "build_output"],
  ["build", "build_output"],
  ["out", "build_output"],
  ["target", "build_output"],
  ["coverage", "build_output"],
  [".next", "build_output"],
  [".turbo", "build_output"],
  // The index itself lives here, and indexing a cache is how a cache grows.
  [".codehaven", "codehaven_state"],
]);

/** File names that are secrets by convention, matched exactly or by prefix. */
const SECRET_NAMES: readonly string[] = [
  ".env",
  ".netrc",
  ".npmrc",
  ".pgpass",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
];

/** Extensions that are secrets by convention. */
const SECRET_EXTENSIONS: readonly string[] = [
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".keystore",
  ".jks",
  ".asc",
  ".gpg",
];

/** Extensions that are not text: indexing them would put bytes in a text index. */
const BINARY_EXTENSIONS: readonly string[] = [
  // images
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".tiff",
  // media
  ".mp3",
  ".mp4",
  ".mov",
  ".wav",
  ".webm",
  ".avi",
  // archives and packages
  ".zip",
  ".tar",
  ".gz",
  ".bz2",
  ".xz",
  ".7z",
  ".rar",
  ".jar",
  ".whl",
  // executables and objects
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".o",
  ".a",
  ".lib",
  ".wasm",
  ".class",
  // documents and fonts
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  // databases
  ".sqlite",
  ".sqlite3",
  ".db",
  ".mdb",
];

/** The largest file the index will hash, in bytes. */
export const MAX_INDEXED_FILE_BYTES = 512 * 1024;

/** The most files one scan will index, so a huge repository cannot exhaust memory. */
export const MAX_INDEXED_FILES = 50_000;

const extensionOf = (name: string): string => {
  const index = name.lastIndexOf(".");
  return index <= 0 ? "" : name.slice(index).toLowerCase();
};

/** Whether a directory name is one the walk must not enter. */
export const ignoredDirectory = (name: string): IgnoreReason | undefined =>
  IGNORED_DIRECTORIES.get(name);

/**
 * Why a file is not indexed, or `undefined` when it is.
 *
 * `name` is the base name; `path` is repository-relative and used only for the
 * extension, because a file called `config` in a directory called `.ssh` is a
 * secret for reasons no extension expresses — and that case is covered by the
 * caller never entering `.ssh`? It is not, so the check below covers it.
 */
export const ignoredFile = (options: {
  readonly path: string;
  readonly name: string;
  readonly size: number;
  readonly maxFileBytes?: number;
}): IgnoreReason | undefined => {
  const name = options.name.toLowerCase();
  const extension = extensionOf(name);

  // `.env` and every `.env.local`, `.env.production` beside it.
  if (SECRET_NAMES.some((secret) => name === secret || name.startsWith(`${secret}.`))) {
    return "secret_file";
  }
  if (SECRET_EXTENSIONS.includes(extension)) {
    return "secret_file";
  }
  // A directory named `.ssh` is not a secret by extension, and the files in it
  // have no extension at all. The path is the only thing that says so.
  if (/(^|\/)\.ssh\//.test(options.path.toLowerCase())) {
    return "secret_file";
  }
  if (BINARY_EXTENSIONS.includes(extension)) {
    return "binary_file";
  }
  if (options.size > (options.maxFileBytes ?? MAX_INDEXED_FILE_BYTES)) {
    return "too_large";
  }
  return undefined;
};
