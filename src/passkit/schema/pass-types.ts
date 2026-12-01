import type { Json } from '../types.ts';
import type {
  BARCODE_FORMATS,
  DATA_DETECTOR_TYPES,
  DATE_STYLES,
  FEATURED_ACTION_TYPES,
  NUMBER_STYLES,
  PERSONALIZATION_FIELDS,
  PREFERRED_STYLE_SCHEMES,
  SHARING_METHODS,
  TEXT_ALIGNMENTS,
  TRANSIT_TYPES,
} from './constants.ts';
import type { SemanticTags } from './semantic-types.ts';

export type BarcodeFormat = (typeof BARCODE_FORMATS)[number];
export type TransitType = (typeof TRANSIT_TYPES)[number];
export type DataDetectorType = (typeof DATA_DETECTOR_TYPES)[number];
export type TextAlignment = (typeof TEXT_ALIGNMENTS)[number];
export type DateStyle = (typeof DATE_STYLES)[number];
export type NumberStyle = (typeof NUMBER_STYLES)[number];
export type FeaturedActionType = (typeof FEATURED_ACTION_TYPES)[number];
export type PreferredStyleScheme = (typeof PREFERRED_STYLE_SCHEMES)[number];
export type SharingMethod = (typeof SHARING_METHODS)[number];
export type PersonalizationFieldName = (typeof PERSONALIZATION_FIELDS)[number];

/** Field dictionary. Unknown keys stay allowed and produce a validator warning. */
export interface PassField {
  /** @plain */
  key: string;
  value: Json;
  /** @plain */
  label?: string;
  /** Only `<a href>` is supported. */
  attributedValue?: Json;
  /** Must contain `%@`. @plain */
  changeMessage?: string;
  /** Back fields only. `[]` disables detection. @plain */
  dataDetectorTypes?: DataDetectorType[] | string[];
  /** Not allowed on primary and back fields. @plain */
  textAlignment?: TextAlignment | string;
  /** @plain */
  dateStyle?: DateStyle | string;
  /** @plain */
  timeStyle?: DateStyle | string;
  isRelative?: boolean;
  ignoresTimeZone?: boolean;
  /** Number values only; exclusive with numberStyle. @plain */
  currencyCode?: string;
  /** @plain */
  numberStyle?: NumberStyle | string;
  /** Second auxiliary row; eventTicket auxiliaryFields only. */
  row?: 0 | 1;
  semantics?: SemanticTags;
  /** @plain */
  _id?: string;
  [key: string]: Json | undefined;
}

export interface PassFields {
  headerFields?: PassField[];
  primaryFields?: PassField[];
  secondaryFields?: PassField[];
  auxiliaryFields?: PassField[];
  backFields?: PassField[];
  /** Poster event tickets and poster generic (iOS 18+). */
  additionalInfoFields?: PassField[];
  /** Poster generic only (iOS 27); only the first is shown. */
  footerFields?: PassField[];
  /** boardingPass only; required there. @plain */
  transitType?: TransitType | string;
  [key: string]: Json | PassField[] | undefined;
}

export interface PassBarcode {
  /** @plain */
  format: BarcodeFormat | (string & {});
  /** @plain */
  message: string;
  /** @plain */
  messageEncoding: string;
  /** @plain */
  altText?: string;
}

export interface PassLocation {
  latitude: number;
  longitude: number;
  altitude?: number;
  /** @plain */
  relevantText?: string;
  /** Meters, > 0. Can only shrink the default radius. Honoured per location, not at the root. */
  maxDistance?: number;
}

export interface PassBeacon {
  /** @plain */
  proximityUUID: string;
  major?: number;
  minor?: number;
  /** @plain */
  relevantText?: string;
  /** @plain */
  name?: string;
}

/** Either `{startDate, endDate}` or a single moment (`date` from iOS 26, `relevantDate` for iOS 18). */
export interface RelevantDateEntry {
  /** @plain */
  startDate?: string;
  /** @plain */
  endDate?: string;
  /** @plain */
  date?: string;
  /** @plain */
  relevantDate?: string;
}

export interface PassNfc {
  /** At most 64 bytes. @plain */
  message: string;
  /** Base64 X.509 SPKI, ECDH P-256, no PEM header. @plain */
  encryptionPublicKey: string;
  requiresAuthentication?: boolean;
}

export interface FeaturedAction {
  /** @plain */
  identifier: string;
  /** @plain */
  type: FeaturedActionType | (string & {});
  /** Required unless type is `place`. `tel:` for `call`. @tappable */
  url?: string;
  /** Required for `place`; replaces `url`. @opaque */
  placeIdentifier?: string;
  /** @plain */
  _id?: string;
  [key: string]: Json | undefined;
}

export interface PassSharing {
  method?: SharingMethod;
  /** @tappable */
  url?: string;
  /** @plain */
  text?: string;
}

export interface RemoteImageUrl {
  /** @tappable */
  URL: string;
  /** @plain */
  SHA256: string;
  scale?: 1 | 2 | 3;
  /** Bytes, at most 2 MB. */
  size: number;
}

export interface RemoteImage {
  URLs?: RemoteImageUrl[];
  reuseExisting?: boolean;
}

export interface UpcomingEventUrls {
  /** @tappable */
  accessibilityURL?: string;
  /** @tappable */
  addOnURL?: string;
  /** @tappable */
  bagPolicyURL?: string;
  /** @tappable */
  contactVenueEmail?: string;
  /** @tappable */
  contactVenuePhoneNumber?: string;
  /** @tappable */
  contactVenueWebsite?: string;
  /** @tappable */
  directionsInformationURL?: string;
  /** @tappable */
  merchandiseURL?: string;
  /** @tappable */
  orderFoodURL?: string;
  /** @tappable */
  parkingInformationURL?: string;
  /** @tappable */
  purchaseParkingURL?: string;
  /** @tappable */
  sellURL?: string;
  /** @tappable */
  transferURL?: string;
  /** @tappable */
  transitInformationURL?: string;
}

export interface UpcomingPassInformationEntry {
  /** @plain */
  identifier: string;
  /** @plain */
  name: string;
  type: 'event';
  dateInformation?: {
    /** @plain */
    date?: string;
    ignoreTimeComponents?: boolean;
    isAllDay?: boolean;
    isUnannounced?: boolean;
    isUndetermined?: boolean;
    /** @plain */
    timeZone?: string;
  };
  isActive?: boolean;
  semantics?: SemanticTags;
  additionalInfoFields?: PassField[];
  backFields?: PassField[];
  URLs?: UpcomingEventUrls;
  images?: { headerImage?: RemoteImage; venueMap?: RemoteImage };
  auxiliaryStoreIdentifiers?: number[];
}

/** personalization.json */
export interface PersonalizationJson {
  requiredPersonalizationFields: PersonalizationFieldName[];
  /** @plain */
  description: string;
  /** @plain */
  termsAndConditions?: string;
}

/** Event guide keys (poster event tickets, iOS 18) and airline service keys (iOS 26). */
export interface PassUrlKeys extends UpcomingEventUrls {
  /** @tappable */
  changeSeatURL?: string;
  /** @tappable */
  entertainmentURL?: string;
  /** @tappable */
  managementURL?: string;
  /** @tappable */
  purchaseAdditionalBaggageURL?: string;
  /** @tappable */
  purchaseLoungeAccessURL?: string;
  /** @tappable */
  purchaseWifiURL?: string;
  /** @tappable */
  registerServiceAnimalURL?: string;
  /** @tappable */
  reportLostBagURL?: string;
  /** @tappable */
  requestWheelchairURL?: string;
  /** @tappable */
  upgradeURL?: string;
  /** @tappable */
  transitProviderEmail?: string;
  /** @tappable */
  transitProviderPhoneNumber?: string;
  /** @tappable */
  transitProviderWebsiteURL?: string;
  /** iOS 26.1 @tappable */
  trackBagsURL?: string;
  /** @opaque */
  businessChatIdentifier?: string;
}

/** pass.json. Known keys are typed; anything else is allowed and produces a validator warning. */
export interface PassJson extends PassUrlKeys {
  formatVersion: 1;
  /** @plain */
  passTypeIdentifier: string;
  /** @plain */
  teamIdentifier: string;
  /** @plain */
  serialNumber: string;
  /** @plain */
  organizationName: string;
  /** @plain */
  description: string;

  // Styles
  generic?: PassFields;
  /** iOS 27. Pair with a legacy style for earlier systems. */
  posterGeneric?: PassFields;
  storeCard?: PassFields;
  coupon?: PassFields;
  eventTicket?: PassFields;
  boardingPass?: PassFields;
  /** @plain */
  preferredStyleSchemes?: (PreferredStyleScheme | (string & {}))[];

  // Appearance
  /** @plain */
  logoText?: string;
  /** iOS 18.1, poster event tickets. @plain */
  eventLogoText?: string;
  /** @plain */
  foregroundColor?: string;
  /** @plain */
  backgroundColor?: string;
  /** @plain */
  labelColor?: string;
  /** Undocumented. @plain */
  stripColor?: string;
  /** @plain */
  footerBackgroundColor?: string;
  useAutomaticColors?: boolean;
  suppressHeaderDarkening?: boolean;
  /** Pass Builder only, unverified. @plain */
  logoSymbolName?: string;
  /** No-op since iOS 7. */
  suppressStripShine?: boolean;
  /** @plain */
  groupingIdentifier?: string;

  // Barcodes
  /** Deprecated (iOS 8 and earlier). */
  barcode?: PassBarcode;
  barcodes?: PassBarcode[];

  // Relevance
  locations?: PassLocation[];
  /** Root value is reportedly ignored; set it per location. */
  maxDistance?: number;
  beacons?: PassBeacon[];
  /** Deprecated in iOS 18; still read by earlier systems. @plain */
  relevantDate?: string;
  relevantDates?: RelevantDateEntry[];

  // Lifecycle
  /** @plain */
  expirationDate?: string;
  voided?: boolean;

  // Web service and apps
  /** @tappable */
  webServiceURL?: string;
  /** @plain */
  authenticationToken?: string;
  associatedStoreIdentifiers?: number[];
  /** @tappable */
  appLaunchURL?: string;
  auxiliaryStoreIdentifiers?: number[];
  userInfo?: Json;

  // Sharing
  sharingProhibited?: boolean;
  /** Undocumented. */
  sharing?: PassSharing;

  nfc?: PassNfc;
  semantics?: SemanticTags;
  /** iOS 27. At most two; not shown on poster event tickets and semantic boarding passes. */
  featuredActions?: FeaturedAction[];
  /** iOS 26, poster event tickets. */
  upcomingPassInformation?: UpcomingPassInformationEntry[];

  [key: string]: unknown;
}
