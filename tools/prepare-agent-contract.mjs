// Compile the same source into the backend CommonJS graph without changing its rootDir
// or importing the extension's TypeScript/ESM package at runtime.
import {copyFile} from 'node:fs/promises';
await copyFile(
 new URL('../packages/shared/src/agent.ts',import.meta.url),
 new URL('../apps/backend/src/agent-contract.generated.ts',import.meta.url),
);
await copyFile(
 new URL('../packages/shared/src/objective-plan.ts',import.meta.url),
 new URL('../apps/backend/src/objective-plan.generated.ts',import.meta.url),
);
await copyFile(
 new URL('../packages/shared/src/conversation.ts',import.meta.url),
 new URL('../apps/backend/src/conversation.generated.ts',import.meta.url),
);
