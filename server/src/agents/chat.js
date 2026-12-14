export const isEmergencyMessage = (message) => /emergency|sos|can't breathe|cannot breathe|chest pain|unconscious|severe bleeding|not breathing|overdose/i.test(message);

export const safeFallback = (message) => {
  if (isEmergencyMessage(message)) return 'If someone may be in immediate danger, call local emergency services now (India: 112). This chat cannot dispatch help. If safe, contact a trusted person nearby. I can help organize follow-up once you are safe.';
  return 'AI answers are not enabled yet. Add a Gemini or OpenAI API key to the server configuration and restart the API. Until then, I can point you to CareBridge’s appointments, reminders, clinics, and reports pages.';
};
