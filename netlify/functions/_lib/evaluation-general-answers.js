const OPTIONS = Object.freeze({
    experience: ['never', 'private', 'school', 'other'],
    previousLessons: ['none', 'one-to-five', 'six-to-nineteen', 'twenty-plus'],
    previousExam: ['never', 'yes'],
    otherPermit: ['none', 'am', 'motorcycle', 'other'],
    code: ['obtained', 'preparing', 'not-started'],
    transmission: ['manual', 'auto', 'undecided'],
    vehicleControls: ['yes', 'a-little', 'no'],
    roadExperience: ['regular', 'occasional', 'none'],
    confidence: ['comfortable', 'some-concern', 'very-concerned', 'unsure'],
    goal: ['work', 'studies', 'daily-life', 'other'],
    availability: ['weekday', 'evening', 'weekend', 'variable'],
    passengerExperience: ['frequent', 'occasional', 'rare'],
    learningInterest: ['high', 'moderate', 'unsure'],
    learningFeeling: ['pleased', 'mixed', 'concerned', 'unsure'],
    setbackReaction: ['ask-and-retry', 'need-a-break', 'unsure'],
    learningConfidence: ['confident', 'need-support', 'unsure'],
    safetyKnowledge: ['some', 'none', 'unsure'],
    selfAssessment: ['beginner', 'some-experience', 'experienced', 'unsure']
});

function validateAnswers(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const answers = {};
    for (const [key, choices] of Object.entries(OPTIONS)) {
        if (!choices.includes(input[key])) return null;
        answers[key] = input[key];
    }
    const note = String(input.note || '').trim();
    if (note.length > 500) return null;
    answers.note = note;
    return answers;
}

module.exports = { OPTIONS, validateAnswers };
