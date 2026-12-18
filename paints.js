// Farrow & Ball names as they appear in the CabinetSense paint library
// (_Common/Farrrow and Ball, 120 colours), with that library's misspellings mapped to the real name.

export const FARROW_AND_BALL = "Farrow & Ball";

const NAMES = `All White|Babouche|Ball Green|Blackened|Blazer|Blue Gray|Blue Ground|Bone|Borrowed Light|Brassica|Brinjal|Cabbage White|Calamine|Calluna|Card Room Green|Charleston Gray|Charlotte's Locks|Cinder Rose|Citron|Cook's Blue|Cooking Apple Green|Cord|Cornforth White|Cromarty|Dayroom Yellow|De Nimes|Dead Salmon|Dimity|Dimpse|Dix Blue|Dorset Cream|Dove Tale|Down Pipe|Drop Cloth|Eating Room Red|Elephant's Breath|Farrow's Cream|French Gray|Great White|Green Blue|Green Ground|Green Smoke|Hague Blue|Hay|House White|Incarnadine|Inchyra Blue|India Yellow|James White|Jitney|Joa's White|Lamp Room Gray|Lichen|Light Blue|Light Gray|Lime White|London Clay|London Stone|Lulworth Blue|Mahogany|Manor House Gray|Matchstick|Middleton Pink|Mizzle|Mole's Breath|Mouse's Back|Nancy's Blushes|New White|Off-Black|Off-White|Old White|Oval Room Blue|Oxford Stone|Pointing|Pale Hound|Pale Powder|Parma Gray|Pavilion Blue|Pavilion Gray|Peignoir|Pelt|Picture Gallery Red|Pigeon|Pink Ground|Pitch Blue|Plummett|Preference Red|Purbeck Stone|Rectory Red|Radicchio|Railings|Rangwali|Red Earth|Stony Ground|Salon Drab|Savage Ground|School House White|Setting Plaster|Shaded White|Shadow White|Skimming Stone|Skylight|Slipper Satin|St Giles Blue|Stiffkey Blue|String|Strong White|Studio Green|Sudbury Yellow|Sulking Room Pink|Tallow|Tanner's Brown|Teresa's Green|Treron|Vardo|Vert De Terre|Wevet|Wimborne White|White Tie|Yellow Ground`.split("|");

// Library spelling -> real name
const ALIASES = {
  "Blue Grey": "Blue Gray", "French Grey": "French Gray", "Pavillon Gray": "Pavilion Gray", "Ractory Red": "Rectory Red",
  "Radichio": "Radicchio", "Sr Giles Blue": "St Giles Blue", "Sudburry Yellow": "Sudbury Yellow", "Terresa's Green": "Teresa's Green",
};
const squash = s => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const BY_NAME = new Map([...NAMES.map(n => [squash(n), n]), ...Object.entries(ALIASES).map(([k, v]) => [squash(k), v])]);

// The Farrow & Ball colour a CabinetSense surface name refers to, or null.
export const farrowAndBall = name => BY_NAME.get(squash(name || "")) ?? null;
export const FB_COUNT = NAMES.length;
