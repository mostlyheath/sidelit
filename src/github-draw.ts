// Crepe's writer, told to keep GitHub alert markers and references with no note as they are written (github-syntax.ts).
import { $remark } from "@milkdown/kit/utils";
import { keepSyntax } from "./github-syntax";

export const keepGithubSyntax = $remark("sidelitKeepSyntax", () => keepSyntax as never);
