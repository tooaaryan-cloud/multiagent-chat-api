const { AgentMailClient } = require('agentmail');
const { MAIL_KEY, INBOX_ID, MAIL_RECIPIENT } = require('../config/constants');

const sendWeatherMail = async (report, city) => {
  if (!MAIL_RECIPIENT) {
    throw new Error('MAIL_RECIPIENT is not configured');
  }
  const client = new AgentMailClient({ apiKey: MAIL_KEY });
  try {
    await client.inboxes.messages.send(INBOX_ID, {
      to: MAIL_RECIPIENT,
      subject: `Weather report for city ${city}`,
      text: report
    });
    console.log(`Email successfully sent for city: ${city}`);
    return "Report sent successfully!";
  } catch (error) {
    console.error(`Error in mailService: ${error.message}`);
    throw new Error(`Failed to send email: ${error.message}`);
  }
};

module.exports = { sendWeatherMail };
