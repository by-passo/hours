export const localWorkspace = new URL("http://127.0.0.1:5240");
export const localWorkspaceOrigins = [localWorkspace.origin, `http://localhost:${localWorkspace.port}`] as const;
export const localExtension = new URL("http://127.0.0.1:5241");
