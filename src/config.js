import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const storageDriver = process.env.STORAGE_DRIVER || 'mongodb';
if (!['mongodb', 'memory'].includes(storageDriver)) {
  throw new Error('STORAGE_DRIVER must be mongodb or memory');
}

const defaultLanguage = process.env.DEFAULT_LANGUAGE || 'en';
const fallbackLanguage = process.env.FALLBACK_LANGUAGE || 'en';
const configuredMaxRideMessagesPerChatThread = Number(process.env.MAX_RIDE_MESSAGES_PER_CHAT_THREAD);
const maxRideMessagesPerChatThread = Number.isInteger(configuredMaxRideMessagesPerChatThread) &&
  configuredMaxRideMessagesPerChatThread > 0
  ? configuredMaxRideMessagesPerChatThread
  : 5;

export const config = {
  isDev: process.env.NODE_ENV === 'development',
  storageDriver,
  debugLogMessages: process.env.DEBUG_LOG_MESSAGES === 'true',
  i18n: {
    defaultLanguage,
    fallbackLanguage
  },
  bot: {
    token: process.env.BOT_TOKEN,
    webhookDomain: process.env.WEBHOOK_DOMAIN,
    webhookPath: '/webhook',
    useWebhook: process.env.USE_WEBHOOK === 'true' || false,
    // Port for the webhook server to listen on
    webhookPort: parseInt(process.env.WEBHOOK_PORT, 10) || 8080
  },
  mongodb: {
    uri: process.env.MONGODB_URI || 'mongodb://localhost:27017/bikebot'
  },
  dateFormat: {
    locale: 'en-GB',
    date: {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    },
    time: {
      hour: '2-digit',
      minute: '2-digit'
    },
    // Default timezone for date/time conversions (e.g., 'Europe/London', 'America/New_York')
    // If not set, the server's local timezone will be used
    defaultTimezone: process.env.DEFAULT_TIMEZONE || null
  },
  routeProviders: {
    getgpx: {
      domain: 'getgpx.link',
      patterns: [
        /^https?:\/\/getgpx\.link\/tracks\/[A-Za-z0-9_-]+\/?(?:[?#][^\s]*)?$/
      ]
    },
    strava: {
      domain: 'strava.com',
      patterns: [
        /https?:\/\/(?:www\.)?strava\.com\/routes\/\d+/,
        /https?:\/\/(?:www\.)?strava\.com\/activities\/\d+/
      ]
    },
    ridewithgps: {
      domain: 'ridewithgps.com',
      patterns: [
        /https?:\/\/(?:www\.)?ridewithgps\.com\/routes\/\d+/,
        /https?:\/\/(?:www\.)?ridewithgps\.com\/trips\/\d+/
      ]
    },
    komoot: {
      domain: 'komoot.com',
      patterns: [
        /https?:\/\/(?:www\.)?komoot\.com\/tour\/\d+/
      ]
    },
    garmin: {
      domain: 'connect.garmin.com',
      patterns: [
        /https?:\/\/connect\.garmin\.com\/modern\/activity\/\d+/,
        /https?:\/\/connect\.garmin\.com\/modern\/course\/\d+/,
        /https?:\/\/connect\.garmin\.com\/app\/activity\/\d+/,
        /https?:\/\/connect\.garmin\.com\/app\/course\/\d+/
      ]
    }
  },
  maxParticipantsDisplay: parseInt(process.env.MAX_PARTICIPANTS_DISPLAY, 10) || 20,
  maxRideMessagesPerChatThread,
  strava: {
    clientId:     process.env.STRAVA_CLIENT_ID     || null,
    clientSecret: process.env.STRAVA_CLIENT_SECRET || null,
    refreshToken: process.env.STRAVA_REFRESH_TOKEN || null,
  },
  aiRide: {
    provider: process.env.AIRIDE_PROVIDER?.trim().toLowerCase() || null,
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
    geminiModel: process.env.GEMINI_MODEL?.trim() || undefined,
    anthropicApiKey: process.env.ANTHROPIC_API_KEY?.trim() || null,
  }
}; 
