// Shared build-time values for pages that read repository files.
import { findRepoRoot } from './content.ts';

export const REPO_ROOT = process.env.SITE_REPO_ROOT ?? findRepoRoot();
