import { ORDER_STATUS } from "../../config/constants";
import { SupportTools } from "./support.tool";

// Works with any OpenAI-compatible API. Returns null so the caller can use the template answer.
export async function llmAnswer(
  orderId: string,
  question: string,
  grounded: { orderStatus: string; delayCategory: string; answer: string }
): Promise<string | null> {
  const { LLM_API_KEY, LLM_BASE_URL, LLM_MODEL } = process.env;
  if (!LLM_API_KEY || !LLM_BASE_URL || !LLM_MODEL) return null;

  const tools = [{
    type: "function",
    function: {
      name: "get_order_snapshot",
      description: "Read the live data for the customer's order",
      parameters: { type: "object", properties: {} },
    },
  }];
  const messages: unknown[] = [
    { role: "system", content: "You are food delivery support. Call the tool, then answer briefly using only its data. Never invent a status, time or reason." },
    { role: "user", content: question },
  ];
  const chat = async (tool_choice: "required" | "none") => {
    const res = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY}` },
      body: JSON.stringify({ model: LLM_MODEL, messages, tools, tool_choice }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`LLM ${res.status}`);
    return ((await res.json()) as any).choices[0].message;
  };

  try {
    const first = await chat("required");
    if (!first.tool_calls?.length) return null;
    // The order ID is fixed here, so the model cannot read another order
    const data = JSON.stringify({ ...(await new SupportTools().getOrderSnapshot(orderId)), ...grounded });
    messages.push(first);
    for (const call of first.tool_calls) {
      messages.push({ role: "tool", tool_call_id: call.id, content: data });
    }
    const text: string | undefined = (await chat("none")).content;
    // Reject answers that name a status the order is not in
    const wrong = ORDER_STATUS.some((s) => s !== grounded.orderStatus && text?.includes(s));
    return text && !wrong ? text : null;
  } catch (err) {
    console.error("[support] LLM failed:", err);
    return null;
  }
}
