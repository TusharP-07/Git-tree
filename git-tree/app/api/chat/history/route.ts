import { auth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

export async function DELETE(request: Request) {
  if (request.headers.get("x-delete-history") !== "1" || request.headers.get("sec-fetch-site") === "cross-site") return new Response(null,{status:403});
  const session = await auth();
  if (!session?.user.id) return new Response(null,{status:401});
  if (!supabase) return new Response(null,{status:503});
  const {error} = await supabase.from("chat_history").delete().eq("user_id",session.user.id);
  return new Response(null,{status:error ? 503 : 204});
}
