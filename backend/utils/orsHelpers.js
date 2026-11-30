
const axios = require("axios");


async function geocodeAddress(address, apiKey) {
  if (!address) {
    throw new Error("Address is required for geocoding.");
  }

  if (!apiKey) {
    throw new Error("ORS API key is missing.");
  }

  const GIS_URL =
    "https://maps.brookhavenga.gov/arcgis/rest/services/BaseLayers/MapServer/0/query";

  try {
    const parts = address
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

    if (parts.length < 2) {
      throw new Error(`Address format is incomplete: ${address}`);
    }

    const street = parts[0];
    let city;
    let stateZip;

    if (parts.length === 2) {
      const match = parts[1].match(
        /^(.+?)\s+([A-Z]{2})\s+(\d{5})(?:-\d{4})?$/i
      );

      if (!match) {
        throw new Error(
          `Could not parse city/state/ZIP: ${parts[1]}`
        );
      }

      city = match[1].trim();
      stateZip = `${match[2]} ${match[3]}`;
    } else {
      city = parts[1];
      stateZip = parts[2];
    }

    const stateZipMatch = stateZip.match(
      /^([A-Z]{2})\s+(\d{5})(?:-\d{4})?$/i
    );

    if (!stateZipMatch) {
      throw new Error(
        `Could not separate state and ZIP: ${stateZip}`
      );
    }

    const state = stateZipMatch[1].toUpperCase();
    const postalcode = stateZipMatch[2];

    const requestedHouseNumber =
      street.match(/^\s*(\d+[A-Z]?)\b/i)?.[1];

    if (!requestedHouseNumber) {
      throw new Error(
        `Could not identify street number: ${street}`
      );
    }

    console.log("📍 Address sent to Pelias:", {
      street,
      city,
      state,
      postalcode,
    });

    // Normalize street suffixes for the Brookhaven GIS database.
    const suffixMap = {
      HWY: "HIGHWAY",
      HIGHWAY: "HIGHWAY",
      RD: "ROAD",
      ROAD: "ROAD",
      ST: "STREET",
      STREET: "STREET",
      DR: "DRIVE",
      DRIVE: "DRIVE",
      AVE: "AVENUE",
      AVENUE: "AVENUE",
      BLVD: "BOULEVARD",
      BOULEVARD: "BOULEVARD",
      PKWY: "PARKWAY",
      PARKWAY: "PARKWAY",
      LN: "LANE",
      LANE: "LANE",
      CT: "COURT",
      COURT: "COURT",
      PL: "PLACE",
      PLACE: "PLACE",
      TRL: "TRAIL",
      TRAIL: "TRAIL",
    };

    const streetTokens = street
      .replace(/^\s*\d+[A-Z]?\s*/i, "")
      .trim()
      .toUpperCase()
      .split(/\s+/);

    // Remove a trailing directional indicator.
    const directions = ["N", "S", "E", "W", "NE", "NW", "SE", "SW"];

    if (directions.includes(streetTokens.at(-1))) {
      streetTokens.pop();
    }

    let suffix = "";

    if (suffixMap[streetTokens.at(-1)]) {
      suffix = suffixMap[streetTokens.pop()];
    }

    const baseName = streetTokens.join(" ").trim();

    if (!baseName) {
      throw new Error(`Could not identify street name: ${street}`);
    }

    // Optional apartment/unit identifier at the end of the street field.
    // The GIS fallback will use it when multiple unit records exist.
    const unitMatch = street.match(
      /\b(?:APT|APARTMENT|UNIT|STE|SUITE)\s*#?\s*([A-Z0-9-]+)\s*$/i
    );

    const requestedUnit = unitMatch?.[1]
      ?.replace(/[^A-Z0-9]/gi, "")
      .toUpperCase();

    // First attempt: Pelias.
    try {
      const res = await axios.get(
        "https://api.heigit.org/pelias/v1/search/structured",
        {
          params: {
            address: street,
            locality: city,
            region: state,
            postalcode,
            country: "United States",
            size: 5,
          },
          headers: {
            Authorization: apiKey,
          },
        }
      );

      console.log(
        "🔍 RAW PELIAS RESPONSE:",
        JSON.stringify(res.data, null, 2)
      );

      const result = res.data?.features?.[0];
      const properties = result?.properties;
      const coords = result?.geometry?.coordinates;

      if (!result || !properties || !coords) {
        throw new Error(
          "Pelias did not return an address with coordinates."
        );
      }

      console.log("📍 Pelias result:", {
        label: properties.label,
        layer: properties.layer,
        match_type: properties.match_type,
        confidence: properties.confidence,
        accuracy: properties.accuracy,
        housenumber: properties.housenumber,
        street: properties.street,
        postalcode: properties.postalcode,
        coordinates: coords,
      });

      if (properties.layer !== "address") {
        throw new Error(
          `Pelias returned ${properties.layer}, not a street address.`
        );
      }

      if (properties.match_type === "fallback") {
        throw new Error(
          "Pelias returned a fallback result, not a matching address."
        );
      }

      if (
        String(properties.housenumber).toLowerCase() !==
        requestedHouseNumber.toLowerCase()
      ) {
        throw new Error(
          `House number mismatch. Requested ${requestedHouseNumber}, ` +
            `matched ${properties.housenumber}.`
        );
      }

      if (
        properties.postalcode &&
        String(properties.postalcode).slice(0, 5) !== postalcode
      ) {
        throw new Error(
          `ZIP code mismatch. Requested ${postalcode}, ` +
            `matched ${properties.postalcode}.`
        );
      }

      if (
        !Array.isArray(coords) ||
        coords.length < 2 ||
        !Number.isFinite(Number(coords[0])) ||
        !Number.isFinite(Number(coords[1]))
      ) {
        throw new Error("Pelias returned invalid coordinates.");
      }

      console.log("✅ Using Pelias coordinates:", coords);

      return coords;
    } catch (peliasError) {
      console.warn(
        "⚠️ Pelias failed. Trying Brookhaven GIS fallback:",
        peliasError.message
      );
    }

    // Second attempt: official City of Brookhaven Address Point GIS.
    console.log("🏠 Searching Brookhaven GIS:", {
      houseNumber: requestedHouseNumber,
      baseName,
      suffix,
      postalcode,
    });

    const escapeSql = (value) =>
      String(value).replace(/'/g, "''");

    let whereClause =
      `ADDRESS_NU = ${Number(requestedHouseNumber)}` +
      ` AND BASE_NAME = '${escapeSql(baseName)}'` +
      ` AND ZIP = '${escapeSql(postalcode)}'`;

    if (suffix) {
      whereClause +=
        ` AND SUFFIX_TYP = '${escapeSql(suffix)}'`;
    }

    const gisRes = await axios.get(GIS_URL, {
      params: {
        where: whereClause,
        outFields: "*",
        returnGeometry: true,
        outSR: 4326,
        f: "json",
      },
    });

    if (gisRes.data?.error) {
      throw new Error(
        `Brookhaven GIS error: ${JSON.stringify(gisRes.data.error)}`
      );
    }

    const features = gisRes.data?.features || [];

    console.log(
      "🔍 BROOKHAVEN GIS RESULTS:",
      JSON.stringify(features, null, 2)
    );

    if (features.length === 0) {
      throw new Error(
        `Brookhaven GIS could not find ${address}.`
      );
    }

    // If the address has multiple unit records, identify the requested unit.
    let selectedFeature;

    if (requestedUnit) {
      selectedFeature = features.find((feature) => {
        const gisUnit = [
          feature.attributes?.UNIT_TYPE,
          feature.attributes?.UNIT,
        ]
          .filter(Boolean)
          .join("")
          .replace(/[^A-Z0-9]/gi, "")
          .toUpperCase();

        return gisUnit === requestedUnit;
      });

      if (!selectedFeature) {
        throw new Error(
          `GIS found the street address but could not match apartment/unit ${requestedUnit}.`
        );
      }
    } else if (features.length === 1) {
      selectedFeature = features[0];
    } else {
      const primaryFeatures = features.filter(
        (feature) =>
          feature.attributes?.PRIMARY_SE === "PRIMARY" &&
          !feature.attributes?.UNIT
      );

      if (primaryFeatures.length === 1) {
        selectedFeature = primaryFeatures[0];
      } else {
        throw new Error(
          `GIS returned ${features.length} address/unit records. ` +
            "A unique address point could not be selected."
        );
      }
    }

    const geometry = selectedFeature?.geometry;

    const longitude = Number(geometry?.x);
    const latitude = Number(geometry?.y);

    if (
      !Number.isFinite(longitude) ||
      !Number.isFinite(latitude) ||
      longitude < -180 ||
      longitude > 180 ||
      latitude < -90 ||
      latitude > 90
    ) {
      throw new Error(
        "Brookhaven GIS did not return valid WGS84 coordinates."
      );
    }

    const coordinates = [longitude, latitude];

    console.log("✅ Using Brookhaven GIS coordinates:", {
      address: selectedFeature.attributes?.FULL_ADDR,
      longitude,
      latitude,
      coordinates,
    });

    return coordinates;
  } catch (err) {
    console.error("❌ Error in geocodeAddress:", err.message);

    if (err.response) {
      console.error(
        "❌ API response:",
        err.response.data
      );
    }

    throw err;
  }
}



async function getDrivingDistance(
  startCoords,
  endCoords,
  apiKey
) {
  try {
    console.log("🚗 ORS ROUTE INPUT:", {
      startCoords,
      endCoords,
      startTypes: startCoords.map((value) => typeof value),
      endTypes: endCoords.map((value) => typeof value),
    });

    if (
      !startCoords.every(Number.isFinite) ||
      !endCoords.every(Number.isFinite)
    ) {
      throw new Error(
        `Invalid route coordinates. Start: ${JSON.stringify(startCoords)}, ` +
        `End: ${JSON.stringify(endCoords)}`
      );
    }

    const res = await axios.post(
      "https://api.heigit.org/openrouteservice/v2/directions/driving-car",
      {
        coordinates: [startCoords, endCoords],
      },
      {
        headers: {
          Authorization: apiKey,
          "Content-Type": "application/json",
        },
      }
    );

    return res.data.routes[0].summary.distance / 1609.34;
  } catch (err) {
    console.error(
      "❌ Error in getDrivingDistance:",
      err.message
    );

    if (err.response) {
      console.error(
        "❌ Response:",
        err.response.data
      );
    }

    throw err;
  }
}


function calculateFee(miles) {
  const adjustedMiles = Math.ceil(miles * 2) / 2;

  console.log(
    `📏 Raw ORS Distance: ${miles.toFixed(2)} mi | ` +
      `Adjusted Distance: ${adjustedMiles} mi`
  );

  if (adjustedMiles >= 0 && adjustedMiles <= 3) return 7;
  if (adjustedMiles > 3 && adjustedMiles <= 5) return 12;

  throw new Error("Outside delivery zone (6+ miles)");
}

module.exports = {
  geocodeAddress,
  getDrivingDistance,
  calculateFee,
};
