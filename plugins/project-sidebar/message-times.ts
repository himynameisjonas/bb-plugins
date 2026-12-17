import { z } from "zod";

export const messageTimeTag = (id: string) => "last-message:" + id;
export const messageTimesContract = {
  lastMessageTimes: {
    input: z.object({ keys: z.array(z.string().min(1)) }),
    output: z.record(z.string(), z.number().nullable()),
    keyTags: (key: string) => [messageTimeTag(key)],
  },
};
