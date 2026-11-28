import { readData } from "./account";
import { ApiError, transportApiError } from "./apiError";
import { supabase } from "./client";
import type { Database, Json } from "./database";

type Functions = Database["nuet_api"]["Functions"];
export type RpcArgs<Name extends keyof Functions> = Functions[Name]["Args"];

export async function rpc<Name extends keyof Functions>(name: Name, args: RpcArgs<Name>, signal?: AbortSignal): Promise<Json> {
  if (!supabase) throw new ApiError("TEMPORARY_UNAVAILABLE");
  const query = supabase.rpc(name, args);
  const response = await (signal ? query.abortSignal(signal) : query);
  if (response.error) throw transportApiError(response.status);
  return readData(response.data);
}
