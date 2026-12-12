import { expect, it } from "vitest";
import { rawWorkerQuestionIndex } from "@/lib/aiApplyQuestionIndex";

it("maps a filtered pending question back to its original raw worker-result index", () => {
  expect(rawWorkerQuestionIndex(["What city?"], [1], "What city?")).toBe(1);
});

it("fails closed if pending questions and raw indices are not aligned", () => {
  expect(rawWorkerQuestionIndex(["What city?"], [], "What city?")).toBeNull();
  expect(rawWorkerQuestionIndex(["What city?"], [-1], "What city?")).toBeNull();
});
