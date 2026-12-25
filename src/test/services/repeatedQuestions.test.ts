import { expect, it } from "vitest";
import { withoutRepeatedQuestions } from "@/lib/repeatedQuestions";

const ticket = (app_number: number, candidate_id: string, questions: string[], extra = {}) => ({ app_number, candidate_id, questions, ...extra });

it("asks each candidate a shared question once and names the other tickets it clears", () => {
  expect(withoutRepeatedQuestions([
    ticket(1, "a", ["Do you have a car?", "Why this team?"], { questionIndices: [0, 4] }),
    ticket(2, "a", ["do you have a car?"]),
    ticket(3, "a", ["Notice period", "Do you have a car?"], { questionIndices: [2, 5] }),
    ticket(4, "b", ["Do you have a car?"]),
  ]).map(t => [t.app_number, t.questions, t.questionIndices, t.alsoAnswers])).toEqual([
    [1, ["Do you have a car?", "Why this team?"], [0, 4], [2, 3]],
    [3, ["Notice period"], [2], []],
    [4, ["Do you have a car?"], [0], []],
  ]);
});

it("keeps other choices, employer questions and unread tickets separate", () => {
  const choice = (choices: string[]) => ({ missingQuestionChoices: [{ question: "Shift", choices }] });
  expect(withoutRepeatedQuestions([
    ticket(1, "a", ["Shift", "Why do you want to work here?"], choice(["Day", "Night"])),
    ticket(2, "a", ["Shift", "Why do you want to work here?"], choice(["Day", "Any"])),
    ticket(3, "a", ["Shift"], choice(["Night", "Day"])),
    ticket(4, "a", []),
  ]).map(t => [t.app_number, t.questions])).toEqual([
    [1, ["Shift", "Why do you want to work here?"]], [2, ["Shift", "Why do you want to work here?"]], [4, []]]);
});

it("shows a ticket whole while its draft is open", () => {
  expect(withoutRepeatedQuestions([ticket(1, "a", ["Notice period"]), ticket(2, "a", ["Notice period"])], t => t.app_number === 2)
    .map(t => t.app_number)).toEqual([1, 2]);
});
