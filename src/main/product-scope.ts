import type { NextFunction, Request, Response } from "express";
import scopeConfig from "../../config/product-scope.json" with { type: "json" };

export interface ProductScope {
  maxImages: number;
  runtime: Record<string, unknown>;
}

// Keep the installed UI intact. Remove unrelated product surfaces at the
// gateway as well as their entry points in the pinned frontend adapter.
const unusedPages =
  /^\/(?:admin|workspace|playground|notes|channels|calendar|automations|apps)(?:\/|$)/;
const unusedWrites =
  /^\/api\/v1\/(?:audio|images|retrieval|knowledge|tools|skills|functions|channels|notes|calendar|automations|folders|configs)(?:\/|$)/;

export const scope = scopeConfig as ProductScope;

export function restrict(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  if (unusedPages.test(request.path)) {
    response.redirect("/");
    return;
  }
  if (
    !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
    (unusedWrites.test(request.path) ||
      request.path === "/api/v1/utils/code/execute")
  ) {
    response.status(403).json({ detail: "此功能不在截图问答中启用" });
    return;
  }
  next();
}
