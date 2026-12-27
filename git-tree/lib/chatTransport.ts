import { DefaultChatTransport, type UIMessage } from "ai";

// Tool results belong to the current server-side generation only.
export function chatTransport<T extends UIMessage>() {
  return new DefaultChatTransport<T>({
    prepareSendMessagesRequest({ messages, body }) {
      const turns = messages.slice(-12).map(m => ({
        role: m.role, parts: m.parts.filter(p => p.type === "text").map(p => ({type:"text", text:p.text})),
      })).filter(m => m.parts.length);
      return { body: { ...body, consent: true, messages: turns } };
    },
  });
}
