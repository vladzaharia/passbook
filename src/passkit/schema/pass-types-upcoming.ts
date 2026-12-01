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
