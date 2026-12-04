import type { Library } from './library.ts';
import type { Logger } from './log.ts';

export interface ServerContext {
  root: string;
  lib: Library;
  log: Logger;
  now: () => Date;
}
