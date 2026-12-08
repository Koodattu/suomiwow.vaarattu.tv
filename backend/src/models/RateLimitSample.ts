import mongoose, { Schema } from "mongoose";

export interface IRateLimitSample {
  bucket: string;
  /** Start of the minute this sample covers. */
  at: Date;
  /** Highest points used seen during the minute. */
  pointsUsed: number;
  pointsMax: number;
  /** WCL's x-ratelimit-remaining: lowest seen during the minute. Absent until a response carries it. */
  requestsRemaining?: number;
  requestsLimit?: number;
}

/** One row per WCL credential bucket per minute, for the admin usage chart. Kept indefinitely. */
const RateLimitSampleSchema = new Schema<IRateLimitSample>({
  bucket: { type: String, required: true },
  at: { type: Date, required: true },
  pointsUsed: { type: Number, required: true },
  pointsMax: { type: Number, required: true },
  // No defaults: $min must find the field missing, since null sorts below every number.
  requestsRemaining: { type: Number },
  requestsLimit: { type: Number },
}, { collection: "wcl_rate_limit_samples", versionKey: false });

RateLimitSampleSchema.index({ bucket: 1, at: 1 }, { unique: true });
// History reads every bucket within a time range.
RateLimitSampleSchema.index({ at: 1 });

export default mongoose.model<IRateLimitSample>("RateLimitSample", RateLimitSampleSchema);
