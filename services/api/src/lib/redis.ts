import { Redis } from "ioredis";
import { config } from "../config.js";

export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });

// Queue and channel names shared with the Go runner. Keep them in sync with services/runner.
export const JOB_QUEUE = "codearena:jobs";
export const RESULT_CHANNEL = "codearena:results";
