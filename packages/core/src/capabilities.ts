import { listProjects } from "./handlers/projects.js";

export const capabilities = [listProjects] as const;
