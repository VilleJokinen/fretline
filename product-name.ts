/**
 * The product's display name: THE ONE PLACE it is set. The app, its Rust side, the installers, the MCP
 * server, the sync server, the website and the Claude plugin all follow it.
 *
 * To rename, don't edit this file by hand: read docs/37-renaming.md first (installed copies need care), then
 * run `bun run rename "New Name"`. It changes the name here and in the files that can't import it.
 *
 * Only what people read follows this. Names that existing data and installs depend on (the data folder, file
 * formats, storage keys, `fretline://` addresses) stay as they are: docs/37 lists each one.
 */
export const PRODUCT_NAME: string = 'Fretline';

/** The name the project started with, as old CHANGELOG entries have it. A rename doesn't change it. */
export const WORKING_NAME: string = 'Fretline';

/** The final name, or null while the app still has its working name. The website and plugin show a placeholder then. */
export const PUBLIC_NAME: string | null = PRODUCT_NAME === WORKING_NAME ? null : PRODUCT_NAME;
