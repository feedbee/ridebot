import { FORMATTED_PARAM_FIELDS, applyFormattedParamFields, clearStaleFormattedFields } from '../utils/ride-formatted-fields.js';
import { getMeetingPoints } from '../utils/start-points.js';
import { speedFieldToInput } from '../utils/pace-groups.js';
import { RouteParser } from '../utils/route-parser.js';
import { FieldProcessor } from '../utils/FieldProcessor.js';
import { config } from '../config.js';
import { t } from '../i18n/index.js';
import { getRideRoutes } from '../utils/route-links.js';
import { UserProfile } from '../models/UserProfile.js';
import { SettingsService } from './SettingsService.js';
import { RIDE_ARCHIVE_AFTER_HOURS, isFutureRideDate, isRideArchived } from './ride-lifecycle.js';

const SELF_ORGANIZER_REFERENCES = new Set([
  'i',
  'me',
  'myself',
  'я',
  'я сам',
  'я сама',
  'сам',
  'сама'
]);

const RIDE_CONTENT_FIELDS = new Set([
  'title', 'category', 'organizer', 'date', 'meetingPoint', 'meetingPoints', 'routes', 'routeLink',
  'distance', 'duration', 'speedMin', 'speedMax', 'cruisingSpeedMin',
  'cruisingSpeedMax', 'speedGroups', 'cruisingSpeedGroups', 'chat', 'additionalInfo',
  ...Object.values(FORMATTED_PARAM_FIELDS).map(field => field.htmlKey)
]);

/**
 * Service class for managing rides and their messages
 */
export class RideService {
  /**
   * @param {import('../storage/interface.js').StorageInterface} storage
   * @param {SettingsService} [settingsService]
   */
  constructor(storage, settingsService = new SettingsService(storage)) {
    this.storage = storage;
    this.settingsService = settingsService;
  }

  translate(language, key, params = {}) {
    return t(language || config.i18n.defaultLanguage, key, params, {
      fallbackLanguage: config.i18n.fallbackLanguage,
      withMissingMarker: config.isDev
    });
  }

  /**
   * Create a new ride
   * @param {Object} rideData - Ride data
   * @param {UserProfile|null} [creatorProfile] - Normalized creator profile
   * @returns {Promise<Object>} - Created ride
   */
  async createRide(rideData, creatorProfile = null) {
    const settings = await this.settingsService.resolveCreateRideSettings({
      creatorProfile,
      input: rideData
    });
    const ride = await this.storage.createRide({
      ...rideData,
      settings
    });

    if (!creatorProfile || creatorProfile.userId !== ride.createdBy) {
      return ride;
    }

    const result = await this.setParticipation(ride.id, creatorProfile, 'joined');
    return result.success ? result.ride : ride;
  }

  /**
   * Create a user-supplied ride after validating its start time at save time.
   * @param {Object} rideData
   * @param {UserProfile|null} [creatorProfile]
   * @param {{language?: string, now?: Date}} [options]
   * @returns {Promise<{ride: Object|null, error: string|null}>}
   */
  async createRideContent(rideData, creatorProfile = null, options = {}) {
    const operationNow = options.now ?? new Date();
    if (!isFutureRideDate(rideData?.date, operationNow)) {
      return { ride: null, error: this.translate(options.language, 'parsers.date.pastDate') };
    }

    const ride = await this.createRide(rideData, creatorProfile);
    return { ride, error: null };
  }

  /**
   * Update an existing ride
   * @param {string} rideId - Ride ID
   * @param {Object} updates - Updates to apply
   * @param {number} [userId] - User ID of the person making the update
   * @returns {Promise<Object>} - Updated ride
   */
  async updateRide(rideId, updates, userId = null) {
    let updatesToApply = { ...updates };
    clearStaleFormattedFields(updatesToApply);

    // Only set updatedBy if userId is provided and there are other updates
    if (userId !== null && Object.keys(updatesToApply).length > 0) {
      updatesToApply.updatedBy = userId;
    }
    return await this.storage.updateRide(rideId, updatesToApply);
  }

  /**
   * Update user-editable ride content while enforcing lifecycle rules.
   * Ride settings are administrative and remain editable after archival.
   * @param {string} rideId
   * @param {Object} updates
   * @param {number|null} [userId]
   * @param {{language?: string, now?: Date}} [options]
   * @returns {Promise<{ride: Object|null, error: string|null}>}
   */
  async updateRideContent(rideId, updates, userId = null, options = {}) {
    const existingRide = await this.storage.getRide(rideId);
    if (!existingRide) {
      return { ride: null, error: this.translate(options.language, 'services.ride.notFound') };
    }

    const operationNow = options.now ?? new Date();
    const changesContent = Object.keys(updates).some(key => RIDE_CONTENT_FIELDS.has(key));
    if (changesContent && isRideArchived(existingRide, operationNow)) {
      const hasNewFutureDate = Object.hasOwn(updates, 'date') &&
        new Date(updates.date).getTime() !== new Date(existingRide.date).getTime() &&
        isFutureRideDate(updates.date, operationNow);
      if (!hasNewFutureDate) {
        return {
          ride: null,
          error: this.translate(options.language, 'services.ride.archivedUpdate', {
            hours: RIDE_ARCHIVE_AFTER_HOURS
          })
        };
      }
    }

    const ride = await this.updateRide(rideId, updates, userId);
    return { ride, error: null };
  }

  /**
   * Get a ride by ID
   * @param {string} rideId - Ride ID
   * @returns {Promise<Object>} - Ride object
   */
  async getRide(rideId) {
    return await this.storage.getRide(rideId);
  }

  /** Atomically append a tracked message.
   * @param {string} rideId
   * @param {Object} message
   */
  async addRideMessage(rideId, message) {
    return await this.storage.addRideMessage(rideId, message);
  }

  /** Atomically remove tracked messages without replacing concurrent additions. */
  async removeRideMessages(rideId, messages) {
    return await this.storage.removeRideMessages(rideId, messages);
  }

  /**
   * Get a ride by its attached group ID
   * @param {number} groupId - Telegram chat ID
   * @returns {Promise<Object|null>} - Ride object or null
   */
  async getRideByGroupId(groupId) {
    return await this.storage.getRideByGroupId(groupId);
  }

  /**
   * Delete a ride
   * @param {string} rideId - Ride ID
   * @returns {Promise<boolean>} - Success status
   */
  async deleteRide(rideId) {
    return await this.storage.deleteRide(rideId);
  }

  /**
   * Get rides created by a user
   * @param {number} userId - User ID
   * @param {number} skip - Number of items to skip
   * @param {number} limit - Maximum number of items to return
   * @returns {Promise<Object>} - List of rides
   */
  async getRidesByCreator(userId, skip, limit) {
    return await this.storage.getRidesByCreator(userId, skip, limit);
  }

  /**
   * Get recently used unique publication destinations for a ride creator.
   * @param {number} userId
   * @param {number} limit
   * @returns {Promise<Array<Object>>}
   */
  async getRecentPublicationDestinations(userId, limit) {
    return await this.storage.getRecentPublicationDestinations(userId, limit);
  }

  /**
   * Get current and future rides where a user is joined or thinking.
   * @param {number} userId - Participant's user ID
   * @param {Date} startOfToday - Inclusive date boundary
   * @param {number} skip - Number of items to skip
   * @param {number} limit - Maximum number of items to return
   * @returns {Promise<Object>} - List of rides
   */
  async getPlannedRides(userId, startOfToday, skip, limit) {
    return await this.storage.getPlannedRides(userId, startOfToday, skip, limit);
  }


  /**
   * Set participant state for a ride
   * @param {string} rideId - Ride ID
   * @param {UserProfile} participantProfile - Participant user profile
   * @param {string} state - The participation state (joined, thinking, skipped)
   * @returns {Promise<Object>} - Success status and updated ride
   */
  async setParticipation(rideId, participantProfile, state) {
    const result = await this.storage.setParticipation(rideId, state, participantProfile);
    const success = result.status === 'changed';
    return {
      ...result,
      success,
      ride: success ? result.ride : null
    };
  }

  /** Select a group through the conditional persistence boundary.
   * @param {string} rideId
   * @param {number} userId
   * @param {string} group
   * @returns {Promise<Object>}
   */
  async setPaceGroup(rideId, userId, group) {
    return this.storage.setPaceGroup(rideId, userId, group);
  }

  /** Select a start point for a participating user.
   * @param {string} rideId
   * @param {number} userId
   * @param {string} group
   * @returns {Promise<Object>}
   */
  async setStartPoint(rideId, userId, group) {
    return this.storage.setStartPoint(rideId, userId, group);
  }

  /** Set participation only if the ride's approval mode still matches the service decision. */
  async setParticipationForRideMode(
    rideId,
    participantProfile,
    state,
    requireParticipationApproval,
    expectedState
  ) {
    if (expectedState === state) return { success: false, ride: null, reason: 'already_in_state' };
    const result = await this.storage.setParticipationForRideMode(
      rideId,
      state,
      participantProfile,
      requireParticipationApproval,
      expectedState
    );
    if (!result) return { success: false, ride: null, reason: 'ride_changed' };
    const success = result.status === 'changed';
    return {
      ...result,
      success,
      ride: success ? result.ride : null,
      reason: success ? undefined : result.status
    };
  }

  /** Atomically decide a currently pending participation application. */
  async decideParticipation(rideId, participantProfile, targetState) {
    const result = await this.storage.setParticipationIfCurrent(
      rideId,
      participantProfile.userId,
      'thinking',
      targetState,
      participantProfile
    );
    if (!result) return { success: false, reason: 'ride_changed' };
    const success = result.status === 'changed';
    return {
      ...result,
      success,
      ride: success ? result.ride : null,
      reason: success ? undefined : result.status
    };
  }

  /**
   * Cancel a ride
   * @param {string} rideId - Ride ID
   * @param {number} userId - User ID
   * @returns {Promise<Object>} - Cancelled ride
   */
  async cancelRide(rideId, userId = null) {
    return this.setRideCancelled(rideId, true, userId);
  }

  async resumeRide(rideId, userId = null) {
    return this.setRideCancelled(rideId, false, userId);
  }

  async setRideCancelled(rideId, cancelled, userId) {
    const result = await this.storage.setRideCancelledIfActive(rideId, cancelled, userId);
    if (!result) return null;
    if (result.status !== 'changed') {
      throw Object.assign(new Error(result.status), { code: result.status });
    }
    return result.ride;
  }

  /**
   * Create a ride from parameters
   * @param {Object} params - Ride parameters
   * @param {number} chatId - Chat ID where the command was issued
   * @param {UserProfile} creatorProfile - Normalized creator profile
   * @returns {Promise<Object>} - Created ride and any errors
   */
  async createRideFromParams(params, chatId, creatorProfile, options = {}) {
    const language = options.language;
    if (!params.title || !params.when) {
      return { 
        ride: null, 
        error: this.translate(language, 'services.ride.pleaseProvideTitleAndDate')
      };
    }

    try {
      // Use FieldProcessor to handle all field processing
      const processorOptions = language ? { language } : undefined;
      const { data, error } = processorOptions
        ? FieldProcessor.processRideFields(params, false, processorOptions)
        : FieldProcessor.processRideFields(params, false);
      if (error) return { ride: null, error };
      
      const routeProcessingError = await this.processRoutesData(data, params, { language });
      if (routeProcessingError) return { ride: null, error: routeProcessingError };
      
      // Set defaults and create ride data
      const rideData = {
        ...data,
        messages: [], // Initialize with empty array
        createdBy: creatorProfile.userId
      };

      applyFormattedParamFields(rideData, params, options.formattedParams);
      
      // Set organizer name - use provided value or default to creator's name
      const inputOrganizer = rideData.organizer;
      rideData.organizer = this.resolveCreateOrganizer(rideData.organizer, creatorProfile, { language });
      if (rideData.organizer !== inputOrganizer) rideData.organizerHtml = null;

      return await this.createRideContent(rideData, creatorProfile, options);
    } catch (error) {
      console.error('Error creating ride:', error);
      return { ride: null, error: this.translate(language, 'services.ride.errorCreatingRide') };
    }
  }

  /**
   * Get default organizer name from user object
   * @param {UserProfile} creatorProfile - Normalized creator profile
   * @returns {string} - Formatted organizer name
   */
  getDefaultOrganizer(creatorProfile) {
    if (!creatorProfile) return '';
    
    let organizerName = '';
    if (creatorProfile.firstName || creatorProfile.lastName) {
      const fullName = `${creatorProfile.firstName || ''} ${creatorProfile.lastName || ''}`.trim();
      if (creatorProfile.username) {
        organizerName = `${fullName} (@${creatorProfile.username})`;
      } else {
        organizerName = fullName;
      }
    } else if (creatorProfile.username) {
      organizerName = creatorProfile.username.includes(' ') ? creatorProfile.username : `@${creatorProfile.username}`;
    }
    return organizerName;
  }

  /**
   * Resolve organizer value for a newly created ride.
   * @param {string} organizer
   * @param {UserProfile|null} creatorProfile
   * @param {{language?: string}} options
   * @returns {string}
   */
  resolveCreateOrganizer(organizer, creatorProfile, options = {}) {
    const normalized = typeof organizer === 'string'
      ? organizer.trim().toLowerCase().replace(/[.!?]+$/g, '')
      : '';
    const refersToCreator = SELF_ORGANIZER_REFERENCES.has(normalized);

    if (!organizer || refersToCreator) {
      return creatorProfile ? this.getDefaultOrganizer(creatorProfile) : '';
    }

    return organizer;
  }

  /**
   * Update a ride from parameters
   * @param {string} rideId - Ride ID
   * @param {Object} params - Update parameters
   * @param {number} [userId] - User ID of the person updating the ride
   * @returns {Promise<Object>} - Updated ride and any errors
   */
  async updateRideFromParams(rideId, params, userId = null, options = {}) {
    const language = options.language;
    try {
      // Use FieldProcessor to handle all field processing for updates
      const processorOptions = language ? { language } : undefined;
      const { data, error } = processorOptions
        ? FieldProcessor.processRideFields(params, true, processorOptions)
        : FieldProcessor.processRideFields(params, true);
      if (error) return { ride: null, error };
      
      const updates = { ...data };
      applyFormattedParamFields(updates, params, options.formattedParams, true);
      
      const routeProcessingError = await this.processRoutesData(updates, params, { language });
      if (routeProcessingError) return { ride: null, error: routeProcessingError };
      
      if (Object.keys(updates).length === 0) {
        // No updates to make, return the current ride
        const ride = await this.storage.getRide(rideId);
        return { ride, error: null };
      }
      
      return await this.updateRideContent(rideId, updates, userId, options);
    } catch (error) {
      console.error('Error updating ride:', error);
      return { ride: null, error: this.translate(language, 'services.ride.errorUpdatingRide') };
    }
  }

  /**
   * Duplicate an existing ride with optional parameter overrides
   * @param {string} originalRideId - ID of the ride to duplicate
   * @param {Object} params - Optional parameters to override
   * @param {UserProfile} creatorProfile - Normalized creator profile
   * @returns {Promise<Object>} - Created ride and any errors
   */
  async duplicateRide(originalRideId, params, creatorProfile, options = {}) {
    const language = options.language;
    const originalRide = await this.getRide(originalRideId);
    if (!originalRide) {
      return { ride: null, error: this.translate(language, 'services.ride.originalRideNotFound') };
    }
    
    // Calculate tomorrow's date as default
    const tomorrow = new Date(originalRide.date);
    tomorrow.setDate(tomorrow.getDate() + 1);
    
    // Merge params with original ride data
    // For fields that can be cleared with '-', use 'undefined' check to distinguish between not provided and explicitly set
    const explicitRouteClear = (Array.isArray(params.route) && params.route.length === 1 && params.route[0] === '-')
      || params.route === '-';
    const mergedParams = {
      title: params.title !== undefined ? params.title : originalRide.title,
      category: params.category !== undefined ? params.category : originalRide.category,
      organizer: params.organizer !== undefined ? params.organizer : originalRide.organizer,
      meet: params.meet !== undefined ? params.meet : getMeetingPoints(originalRide),
      route: explicitRouteClear
        ? []
        : params.route !== undefined
        ? params.route
        : getRideRoutes(originalRide).map(route => route.label ? `${route.label} | ${route.url}` : route.url),
      dist: params.dist !== undefined ? params.dist : originalRide.distance?.toString(),
      duration: params.duration !== undefined ? params.duration : originalRide.duration?.toString(),
      chat: params.chat === '-' ? undefined : (params.chat !== undefined ? params.chat : originalRide.chat),
      info: params.info !== undefined ? params.info : originalRide.additionalInfo
    };
    
    // Handle date with default to tomorrow
    if (params.when) {
      mergedParams.when = params.when;
    } else {
      // Format tomorrow's date for parsing
      mergedParams.when = tomorrow.toISOString();
    }
    
    for (const [paramName, prefix] of [['speed', 'speed'], ['cruisingSpeed', 'cruisingSpeed']]) {
      if (params[paramName] !== undefined) {
        if (params[paramName] !== '-') mergedParams[paramName] = params[paramName];
        continue;
      }
      const input = speedFieldToInput(originalRide, prefix);
      if (input !== undefined) mergedParams[paramName] = input;
    }
    
    // Copy an own ride's complete snapshot, then apply explicit setting overrides.
    const settings = originalRide.createdBy === creatorProfile.userId
      ? SettingsService.getRideSettingsSnapshot(originalRide)
      : {};
    for (const settingName of Object.keys(SettingsService.getSystemRideDefaults())) {
      const explicit = params.settings?.[settingName] ?? params[`settings.${settingName}`];
      const value = explicit !== undefined ? explicit : settings[settingName];
      if (value !== undefined) mergedParams[`settings.${settingName}`] = value;
    }

    const formattedParams = { ...(options.formattedParams || {}) };
    for (const [paramKey, { valueKey, htmlKey }] of Object.entries(FORMATTED_PARAM_FIELDS)) {
      if (params[paramKey] === undefined && originalRide[htmlKey]) {
        formattedParams[paramKey] = {
          text: originalRide[valueKey],
          html: originalRide[htmlKey]
        };
      }
    }

    // Use existing createRideFromParams to handle all the validation and processing
    return await this.createRideFromParams(mergedParams, null, creatorProfile, {
      language,
      formattedParams
    });
  }
  async processRoutesData(data, params, options = {}) {
    if (!data._requiresRouteProcessing) {
      return null;
    }

    const language = options.language;
    let firstDistance = null;
    let firstDuration = null;
    const processedRoutes = [];

    for (const route of data.routes || []) {
      const routeOptions = language ? { language } : undefined;
      const routeInfo = routeOptions
        ? await RouteParser.processRouteInfo(route.url, routeOptions)
        : await RouteParser.processRouteInfo(route.url);
      if (routeInfo.error) {
        return routeInfo.error;
      }

      processedRoutes.push(route.label ? { url: routeInfo.routeLink, label: route.label } : { url: routeInfo.routeLink });

      if (firstDistance === null && routeInfo.distance) {
        firstDistance = routeInfo.distance;
      }
      if (firstDuration === null && routeInfo.duration) {
        firstDuration = routeInfo.duration;
      }
    }

    data.routes = processedRoutes;
    data.routeLink = processedRoutes[0]?.url || '';

    if (firstDistance !== null && !params.dist) {
      data.distance = firstDistance;
    }

    if (firstDuration !== null && !params.duration) {
      data.duration = firstDuration;
    }

    delete data._requiresRouteProcessing;
    return null;
  }
}
