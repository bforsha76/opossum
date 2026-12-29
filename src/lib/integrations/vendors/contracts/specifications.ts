/**
 * OPOSSUM CORE
 * Optimized Processes & Smart Management
 *
 * VC.4B.4 - Canonical Vendor Units, Packaging
 * and Dimensional Specification Contracts
 *
 * External product specifications only.
 *
 * These contracts do not authorize unit conversion,
 * internal material registration, inventory adjustments
 * or engineering specification approval.
 */

import type {
    CanonicalVendorProductIdentity
} from "./product";

import type {
    VendorDecimalString
} from "./pricing";

export const CANONICAL_VENDOR_SPECIFICATIONS_VERSION =
    "1.0.0" as const;

/**
 * Measurement families must remain distinguishable.
 *
 * Conversion between different measurement families
 * requires independently established relationships.
 */
export type VendorMeasurementFamily =
    | "count"
    | "length"
    | "area"
    | "volume"
    | "board-foot"
    | "mass"
    | "angle"
    | "temperature"
    | "time"
    | "pressure"
    | "force"
    | "electrical"
    | "package"
    | "other"
    | "unknown";

export type VendorMeasurementSystem =
    | "metric"
    | "us-customary"
    | "imperial"
    | "unitless"
    | "vendor-specific"
    | "unknown";

/**
 * Proposed canonical measurement vocabulary.
 *
 * US customary and imperial liquid measures
 * intentionally remain separate.
 */
export type VendorCanonicalUnitCode =
    | "each"
    | "pair"
    | "dozen"
    | "mm"
    | "cm"
    | "m"
    | "in"
    | "ft"
    | "yd"
    | "mm2"
    | "cm2"
    | "m2"
    | "in2"
    | "ft2"
    | "yd2"
    | "mm3"
    | "cm3"
    | "m3"
    | "in3"
    | "ft3"
    | "yd3"
    | "board-ft"
    | "ml"
    | "l"
    | "us-fl-oz"
    | "us-qt"
    | "us-gal"
    | "imperial-fl-oz"
    | "imperial-qt"
    | "imperial-gal"
    | "g"
    | "kg"
    | "oz-mass"
    | "lb"
    | "metric-tonne"
    | "us-short-ton"
    | "imperial-long-ton"
    | "degree"
    | "radian"
    | "celsius"
    | "fahrenheit"
    | "kelvin"
    | "second"
    | "minute"
    | "hour"
    | "pa"
    | "kpa"
    | "mpa"
    | "psi"
    | "newton"
    | "lbf"
    | "volt"
    | "ampere"
    | "watt"
    | "ohm"
    | "sheet"
    | "panel"
    | "board"
    | "piece"
    | "roll"
    | "spool"
    | "box"
    | "carton"
    | "case"
    | "bundle"
    | "bag"
    | "pallet"
    | "container"
    | "kit"
    | "set"
    | "other";

/**
 * Original vendor unit information must be retained
 * even when a canonical interpretation is available.
 */
export type VendorMeasurementUnit =
    | {
          readonly status: "recognized";

          readonly sourceUnitCode?: string;
          readonly sourceUnitName: string;

          readonly canonicalUnitCode:
              VendorCanonicalUnitCode;

          readonly family:
              Exclude<VendorMeasurementFamily, "unknown">;

          readonly system:
              VendorMeasurementSystem;
      }
    | {
          readonly status: "unknown";

          readonly sourceUnitCode?: string;
          readonly sourceUnitName?: string;

          readonly familyHint?:
              VendorMeasurementFamily;

          readonly canonicalUnitCode?: never;
      };

export interface VendorMeasuredValue {
    readonly value:
        VendorDecimalString;

    readonly unit:
        VendorMeasurementUnit;

    readonly sourceValue?: string;
}

export interface VendorMeasurementRange {
    readonly minimum?:
        VendorMeasuredValue;

    readonly maximum?:
        VendorMeasuredValue;
}

/**
 * Product dimensions and package dimensions
 * must not be treated as interchangeable.
 */
export type VendorDimensionScope =
    | "product"
    | "usable-material"
    | "package"
    | "shipping"
    | "installation"
    | "other"
    | "unknown";

export type VendorDimensionAxis =
    | "length"
    | "width"
    | "height"
    | "depth"
    | "thickness"
    | "diameter"
    | "inside-diameter"
    | "outside-diameter"
    | "radius"
    | "wall-thickness"
    | "cross-section"
    | "other";

export type VendorDimensionBasis =
    | "nominal"
    | "actual"
    | "finished"
    | "rough"
    | "minimum"
    | "maximum"
    | "approximate"
    | "unknown";

export type VendorSpecificationAuthority =
    | "vendor-reported"
    | "manufacturer-reported"
    | "document-extracted"
    | "connector-derived"
    | "unknown";

/**
 * Authority describes the reported source.
 *
 * It does not establish engineering approval.
 */
export interface VendorDimensionTolerance {
    readonly lowerDeviation?:
        VendorMeasuredValue;

    readonly upperDeviation?:
        VendorMeasuredValue;
}

export interface VendorDimensionalSpecification {
    readonly scope:
        VendorDimensionScope;

    readonly axis:
        VendorDimensionAxis;

    readonly basis:
        VendorDimensionBasis;

    readonly measurement:
        VendorMeasuredValue;

    readonly tolerance?:
        VendorDimensionTolerance;

    readonly authority:
        VendorSpecificationAuthority;

    readonly sourceLabel?: string;
}

export type VendorMaterialProfile =
    | "sheet"
    | "panel"
    | "board"
    | "slab"
    | "veneer"
    | "strip"
    | "bar"
    | "rod"
    | "tube"
    | "pipe"
    | "extrusion"
    | "angle"
    | "channel"
    | "plate"
    | "roll"
    | "liquid"
    | "powder"
    | "granular"
    | "discrete-component"
    | "assembly"
    | "other"
    | "unknown";

export type VendorDirectionalPropertyKind =
    | "grain"
    | "surface-pattern"
    | "fiber"
    | "brushing"
    | "rolling-direction"
    | "other";

export interface VendorDirectionalProperty {
    readonly kind:
        VendorDirectionalPropertyKind;

    readonly direction:
        | "lengthwise"
        | "widthwise"
        | "bidirectional"
        | "nondirectional"
        | "other"
        | "unknown";

    readonly sourceDescription?: string;
}

/**
 * Package identifiers are local to the external
 * product observation and are not internal SKUs.
 */
export interface VendorPackageLevel {
    readonly externalPackageId: string;

    readonly packageUnit:
        VendorMeasurementUnit;

    readonly externalPackageSku?: string;

    readonly contents:
        readonly VendorPackageContent[];

    readonly dimensions?:
        readonly VendorDimensionalSpecification[];

    readonly weights?:
        readonly VendorWeightSpecification[];
}

export type VendorPackageContent =
    | {
          readonly kind: "product";

          readonly quantity:
              VendorMeasuredValue;
      }
    | {
          readonly kind: "nested-package";

          readonly externalPackageId: string;

          readonly quantity:
              VendorDecimalString;
      };

/**
 * Package hierarchies require runtime validation
 * for missing references, duplicate identifiers,
 * invalid quantities and circular relationships.
 */
export interface VendorPackagingSpecification {
    readonly levels:
        readonly VendorPackageLevel[];

    readonly defaultSellingPackageId?: string;

    readonly defaultShippingPackageId?: string;
}

export type VendorWeightBasis =
    | "net-product"
    | "gross-package"
    | "shipping"
    | "tare"
    | "unknown";

export interface VendorWeightSpecification {
    readonly basis:
        VendorWeightBasis;

    readonly measurement:
        VendorMeasuredValue;

    readonly authority:
        VendorSpecificationAuthority;
}

/**
 * Conversion evidence is not conversion authorization.
 *
 * Product-specific relationships must not be reused
 * for unrelated products.
 */
export type VendorConversionEvidenceKind =
    | "standard-unit-definition"
    | "vendor-package-definition"
    | "manufacturer-specification"
    | "technical-document"
    | "measured-product-property"
    | "other";

export interface VendorConversionEvidence {
    readonly kind:
        VendorConversionEvidenceKind;

    readonly sourceReference?: string;

    readonly description?: string;
}

/**
 * Explicit equivalence relationships.
 *
 * Example:
 * one vendor box contains 100 individual fasteners.
 *
 * These relationships do not implement arithmetic
 * or authorize automatic operational conversion.
 */
export interface VendorUnitRelationship {
    readonly externalRelationshipId?: string;

    readonly from:
        VendorMeasuredValue;

    readonly to:
        VendorMeasuredValue;

    readonly scope:
        | "standard-unit"
        | "product-specific"
        | "package-specific";

    readonly externalPackageId?: string;

    readonly evidence:
        readonly VendorConversionEvidence[];
}

/**
 * Additional source properties remain untrusted.
 *
 * A property name or value must not be interpreted
 * as executable instructions.
 */
export type VendorTechnicalPropertyValue =
    | {
          readonly kind: "text";
          readonly value: string;
      }
    | {
          readonly kind: "measurement";
          readonly value: VendorMeasuredValue;
      }
    | {
          readonly kind: "boolean";
          readonly value: boolean;
      }
    | {
          readonly kind: "range";
          readonly value: VendorMeasurementRange;
      }
    | {
          readonly kind: "unknown";
          readonly sourceValue?: string;
      };

export interface VendorTechnicalProperty {
    readonly sourcePropertyName: string;

    readonly value:
        VendorTechnicalPropertyValue;

    readonly authority:
        VendorSpecificationAuthority;
}

export interface CanonicalVendorSpecificationObservation {
    readonly schemaVersion:
        typeof CANONICAL_VENDOR_SPECIFICATIONS_VERSION;

    readonly productIdentity:
        CanonicalVendorProductIdentity;

    readonly observedAt: string;

    readonly sourceUpdatedAt?: string;

    readonly materialProfile?:
        VendorMaterialProfile;

    readonly dimensions:
        readonly VendorDimensionalSpecification[];

    readonly weights:
        readonly VendorWeightSpecification[];

    readonly directionalProperties:
        readonly VendorDirectionalProperty[];

    readonly packaging?:
        VendorPackagingSpecification;

    readonly unitRelationships:
        readonly VendorUnitRelationship[];

    readonly technicalProperties:
        readonly VendorTechnicalProperty[];
}

/**
 * Future conversion evaluation must fail closed
 * when units or relationships are incompatible.
 *
 * No conversion algorithm is implemented here.
 */
export type VendorUnitConversionStatus =
    | "potentially-convertible"
    | "unknown-source-unit"
    | "unknown-target-unit"
    | "incompatible-measurement-family"
    | "product-relationship-required"
    | "package-relationship-required"
    | "ambiguous-relationship"
    | "invalid-relationship"
    | "insufficient-evidence"
    | "engineering-review-required"
    | "unsupported-conversion";