import scopeConfig from "../../config/product-scope.json" with { type: "json" };

export interface ProductScope {
  maxImages: number;
}

// 产品边界：一次提问最多携带的截图数量，聊天层与手机端共用。
export const scope = scopeConfig as ProductScope;
