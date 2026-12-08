// @vitest-environment happy-dom
import { suite } from './markdown-blocks-drive';

// More seeds than tests/markdown-blocks.test.ts, in a worker of their own (tests/markdown-blocks-drive.ts says why).
suite('Markdown written block by block, more generated documents', [], [5, 6, 7, 8, 9, 10, 11, 12]);
