import { ApiError } from "./apiError";
import { rpc, type RpcArgs } from "./rpc";

export async function publishContent(args: RpcArgs<"publish_content">) {
  try { return await rpc("publish_content", args); }
  catch (error) {
    if (error instanceof ApiError && Array.isArray(error.details.findings) && error.details.findings.length) {
      throw new Error(error.details.findings.map((item) => String(item).replaceAll("_", " ")).join(" · "));
    }
    throw error;
  }
}
