// All 77 districts of Nepal with their 753 local levels (6 Metropolitan, 11 Sub-Metropolitan,
// 276 Municipalities, 460 Rural Municipalities).
// Ward counts come from the 2017 local-level restructuring (Wikipedia / NPC lists). Ward counts that
// are not verified yet (Surkhet and the 9 Sudurpashchim districts) are left out on purpose: the ward menu
// then offers 1-35 and nothing is invented.
// IMPORTANT: every lookup below is strictly per district - a district never shows another district's places.

export interface DistrictData {
  district: string;
  province: string;
  localUnits: {
    metroSubMetro: string[];
    municipalities: string[]; // municipalities + rural municipalities
  };
}

// [short name, type (M/S/U/R), wards or 0 when not verified]
type Row = [string, 'M' | 'S' | 'U' | 'R', number];
interface RawDistrict { district: string; province: string; units: Row[]; }

const RAW: RawDistrict[] = [
  { district: "Taplejung", province: "Koshi", units: [
    ["Phungling", "U", 11], ["Sirijanga", "R", 8], ["Phaktanlung", "R", 7],
    ["Sidingba", "R", 7], ["Maiwakhola", "R", 6], ["Meringden", "R", 6],
    ["Pathivara Yangwarak", "R", 6], ["Aatharai Tribeni", "R", 5], ["Mikwakhola", "R", 5],
  ] },
  { district: "Sankhuwasabha", province: "Koshi", units: [
    ["Chainapur", "U", 11], ["Khandabari", "U", 11], ["Dharmadevi", "U", 9],
    ["Madi", "U", 9], ["Panchakhapan", "U", 9], ["Makalu", "R", 6],
    ["Sabhapokhari", "R", 6], ["Bhotkhola", "R", 5], ["Chichila", "R", 5],
    ["Silichong", "R", 5],
  ] },
  { district: "Solukhumbu", province: "Koshi", units: [
    ["Solu Dhudhakunda", "U", 11], ["Thulung Dudhkoshi", "R", 9], ["Mapya Dudhkoshi", "R", 7],
    ["Khumbu Pasanglhamu", "R", 5], ["Likhu Pike", "R", 5], ["Mahakulung", "R", 5],
    ["Necha Salyan", "R", 5], ["Sotang", "R", 5],
  ] },
  { district: "Okhaldhunga", province: "Koshi", units: [
    ["Siddhicharan", "U", 12], ["Champadevi", "R", 10], ["Sunkoshi", "R", 10],
    ["Khiji Demba", "R", 9], ["Likhu", "R", 9], ["Manebhanjyang", "R", 9],
    ["Chishankhu Gadhi", "R", 8], ["Molung", "R", 8],
  ] },
  { district: "Khotang", province: "Koshi", units: [
    ["Diktel Rupakot Majhuwagadhi", "U", 15], ["Halesi Tuwachung", "U", 11], ["Khotehang", "R", 9],
    ["Aiselukharka", "R", 7], ["Diprung Chuichumma", "R", 7], ["Kepilasgadhi", "R", 7],
    ["Baraha Pokhari", "R", 6], ["Jante Dhunga", "R", 6], ["Rawa Besi", "R", 6],
    ["Sakela", "R", 5],
  ] },
  { district: "Bhojpur", province: "Koshi", units: [
    ["Shadananda", "U", 14], ["Bhojpur", "U", 12], ["Aamchowk", "R", 10],
    ["Hatuwagadhi", "R", 9], ["Temkemaiyum", "R", 9], ["Ramprasad Rai", "R", 8],
    ["Arun", "R", 7], ["Pauwa Dunma", "R", 6], ["Salpa Silichho", "R", 6],
  ] },
  { district: "Dhankuta", province: "Koshi", units: [
    ["Dhankuta", "U", 10], ["Pakhribas", "U", 10], ["Sangurigadhi", "R", 10],
    ["Mahalaxmi", "U", 9], ["Chaubise", "R", 8], ["Shahidbhumi", "R", 7],
    ["Chhathar Jorpati", "R", 6],
  ] },
  { district: "Terhathum", province: "Koshi", units: [
    ["Myanglung", "U", 10], ["Laligurans", "U", 9], ["Aatharai", "R", 7],
    ["Chhathar", "R", 6], ["Menchhayayem", "R", 6], ["Phedap", "R", 5],
  ] },
  { district: "Panchthar", province: "Koshi", units: [
    ["Phidim", "U", 14], ["Falelung", "R", 8], ["Miklajung", "R", 8],
    ["Falgunanda", "R", 7], ["Hilihan", "R", 7], ["Yangbarak", "R", 6],
    ["Kummayak", "R", 5], ["Tumbewa", "R", 5],
  ] },
  { district: "Ilam", province: "Koshi", units: [
    ["Suryodaya", "U", 14], ["Ilam", "U", 12], ["Mai", "U", 10],
    ["Deumai", "U", 9], ["Fakfokathum", "R", 7], ["Chulachuli", "R", 6],
    ["Mai Jogmai", "R", 6], ["Mangsebung", "R", 6], ["Rong", "R", 6],
    ["Sandakpur", "R", 5],
  ] },
  { district: "Jhapa", province: "Koshi", units: [
    ["Mechinagar", "U", 15], ["Arjundhara", "U", 11], ["Shivasatakshi", "U", 11],
    ["Bhadrapur", "U", 10], ["Birtamod", "U", 10], ["Damak", "U", 10],
    ["Gauradaha", "U", 9], ["Kankai", "U", 9], ["Barhadashi", "R", 7],
    ["Buddhashanti", "R", 7], ["Jhapa", "R", 7], ["Kachanakawal", "R", 7],
    ["Kamal", "R", 7], ["Gauriganj", "R", 6], ["Haldibari", "R", 5],
  ] },
  { district: "Morang", province: "Koshi", units: [
    ["Biratnagar", "M", 19], ["Sundarharaicha", "U", 12], ["Belbari", "U", 11],
    ["Kerabari", "R", 10], ["Pathari Shanishchare", "U", 10], ["Ratuwamai", "U", 10],
    ["Letang", "U", 9], ["Miklajung", "R", 9], ["Rangeli", "U", 9],
    ["Sunwarshi", "U", 9], ["Urlabari", "U", 9], ["Budhiganga", "R", 7],
    ["Dhanapalthan", "R", 7], ["Gramthan", "R", 7], ["Jahada", "R", 7],
    ["Kanepokhari", "R", 7], ["Katahari", "R", 7],
  ] },
  { district: "Sunsari", province: "Koshi", units: [
    ["Dharan", "S", 20], ["Itahari", "S", 20], ["Duhabi", "U", 12],
    ["Barahachhetra", "U", 11], ["Inaruwa", "U", 10], ["Ramdhuni", "U", 9],
    ["Bhokraha Narsingh", "R", 8], ["Koshi", "R", 8], ["Dewangunj", "R", 7],
    ["Harinagar", "R", 7], ["Barju", "R", 6], ["Gadhi", "R", 6],
  ] },
  { district: "Udayapur", province: "Koshi", units: [
    ["Triyuga", "U", 16], ["Katari", "U", 14], ["Chaudandigadhi", "U", 10],
    ["Belaka", "U", 9], ["Rautamai", "R", 8], ["Udayapurgadhi", "R", 8],
    ["Limchunbung", "R", 5], ["Tapli", "R", 5],
  ] },
  { district: "Saptari", province: "Madhesh", units: [
    ["Rajbiraj", "U", 16], ["Hanumannagar Kankalini", "U", 14], ["Kanchanrup", "U", 12],
    ["Shambhunath", "U", 12], ["Khadak", "U", 11], ["Saptakoshi", "U", 11],
    ["Surunga", "U", 11], ["Bode Barsain", "U", 10], ["Dakneshwori", "U", 10],
    ["Tilathi Koiladi", "R", 8], ["Bishnupur", "R", 7], ["Chhinnamasta", "R", 7],
    ["Agnisair Krishna Sabaran", "R", 6], ["Balan-Bihul", "R", 6], ["Mahadewa", "R", 6],
    ["Rajgadh", "R", 6], ["Rupani", "R", 6], ["Tirahut", "R", 5],
  ] },
  { district: "Siraha", province: "Madhesh", units: [
    ["Lahan", "U", 24], ["Siraha", "U", 22], ["Dhangadhimai", "U", 14],
    ["Golbazar", "U", 13], ["Kalyanpur", "U", 12], ["Mirchaiya", "U", 12],
    ["Karjanha", "U", 11], ["Sukhipur", "U", 10], ["Laxmipur Patari", "R", 6],
    ["Arnama", "R", 5], ["Aurahi", "R", 5], ["Bariyarpatti", "R", 5],
    ["Bhagawanpur", "R", 5], ["Bishnupur", "R", 5], ["Naraha", "R", 5],
    ["Nawarajpur", "R", 5], ["Sakhuwa Nankarkatti", "R", 5],
  ] },
  { district: "Dhanusha", province: "Madhesh", units: [
    ["Janakpurdham", "S", 25], ["Sabaila", "U", 13], ["Ganeshman Charnath", "U", 11],
    ["Mithila", "U", 11], ["Chhireshwornath", "U", 10], ["Mithila Bihari", "U", 10],
    ["Bideha", "U", 9], ["Dhanushadham", "U", 9], ["Hansapur", "U", 9],
    ["Kamala", "U", 9], ["Nagarain", "U", 9], ["Shahidnagar", "U", 9],
    ["Laxminiya", "R", 7], ["Aurahi", "R", 6], ["Janak Nandini", "R", 6],
    ["Mukhiyapatti Musaharmiya", "R", 6], ["Bateshwor", "R", 5], ["Dhanauji", "R", 5],
  ] },
  { district: "Mahottari", province: "Madhesh", units: [
    ["Bardibas", "U", 14], ["Gaushala", "U", 12], ["Jaleshwor", "U", 12],
    ["Balawa", "U", 11], ["Manara Shisawa", "U", 10], ["Aurahi", "U", 9],
    ["Bhangaha", "U", 9], ["Loharpatti", "U", 9], ["Matihani", "U", 9],
    ["Ram Gopalpur", "U", 9], ["Sonama", "R", 8], ["Pipara", "R", 7],
    ["Samsi", "R", 7], ["Ekadara", "R", 6], ["Mahottari", "R", 6],
  ] },
  { district: "Sarlahi", province: "Madhesh", units: [
    ["Barahathawa", "U", 18], ["Lalbandi", "U", 17], ["Ishworpur", "U", 15],
    ["Bagmati", "U", 12], ["Godaita", "U", 12], ["Malangawa", "U", 12],
    ["Balara", "U", 11], ["Hariwan", "U", 11], ["Kabilashi", "U", 10],
    ["Haripur", "U", 9], ["Haripurwa", "U", 9], ["Chakraghatta", "R", 9],
    ["Bishnu", "R", 8], ["Brahmapuri", "R", 7], ["Chandranagar", "R", 7],
    ["Dhanakaul", "R", 7], ["Kaudena", "R", 7], ["Ramnagar", "R", 7],
    ["Basbariya", "R", 6], ["Parsa", "R", 6],
  ] },
  { district: "Rautahat", province: "Madhesh", units: [
    ["Phatuwa Bijayapur", "U", 11], ["Chandrapur", "U", 10], ["Boudhimai", "U", 9],
    ["Brindaban", "U", 9], ["Dewahi Gonahi", "U", 9], ["Gadhimai", "U", 9],
    ["Garuda", "U", 9], ["Gaur", "U", 9], ["Gujara", "U", 9],
    ["Ishanath", "U", 9], ["Katahariya", "U", 9], ["Madhav Narayan", "U", 9],
    ["Maulapur", "U", 9], ["Paroha", "U", 9], ["Rajdevi", "U", 9],
    ["Rajpur", "U", 9], ["Durga Bhagawati", "R", 5], ["Yamunamai", "R", 5],
  ] },
  { district: "Bara", province: "Madhesh", units: [
    ["Kalaiya", "S", 27], ["Jitpur Simara", "S", 24], ["Nijagadh", "U", 13],
    ["Kolhabi", "U", 11], ["Mahagadhimai", "U", 11], ["Simroungadh", "U", 11],
    ["Pacharauta", "U", 9], ["Aadarsha Kotwal", "R", 8], ["Karaiyamai", "R", 8],
    ["Subarna", "R", 8], ["Devtal", "R", 7], ["Pheta", "R", 7],
    ["Prasauni", "R", 7], ["Baragadhi", "R", 6], ["Bishrampur", "R", 5],
    ["Parawanipur", "R", 5],
  ] },
  { district: "Parsa", province: "Madhesh", units: [
    ["Birgunj", "M", 32], ["Pokhariya", "U", 10], ["Bahudarmai", "U", 9],
    ["Parsagadhi", "U", 9], ["Jagarnathpur", "R", 6], ["Sakhuwa Prasauni", "R", 6],
    ["Bindabasini", "R", 5], ["Chhipaharmai", "R", 5], ["Dhobini", "R", 5],
    ["Jirabhawani", "R", 5], ["Kalikamai", "R", 5], ["Pakaha Mainpur", "R", 5],
    ["Paterwa Sugauli", "R", 5], ["Thori", "R", 5],
  ] },
  { district: "Dolakha", province: "Bagmati", units: [
    ["Bhimeshwor", "U", 9], ["Gaurishankar", "R", 9], ["Jiri", "U", 9],
    ["Kalinchowk", "R", 9], ["Baiteshwor", "R", 8], ["Bigu", "R", 8],
    ["Shailung", "R", 8], ["Melung", "R", 7], ["Tamakoshi", "R", 7],
  ] },
  { district: "Sindhupalchok", province: "Bagmati", units: [
    ["Choutara Sangachowkgadhi", "U", 14], ["Melanchi", "U", 13], ["Indrawoti", "R", 12],
    ["Bahrabise", "U", 9], ["Balephi", "R", 8], ["Panchpokhari Thangpal", "R", 8],
    ["Helambu", "R", 7], ["Jugal", "R", 7], ["Lisankhu Pakhar", "R", 7],
    ["Sunkoshi", "R", 7], ["Tripurasundari", "R", 6], ["Bhotekoshi", "R", 5],
  ] },
  { district: "Rasuwa", province: "Bagmati", units: [
    ["Gosaikunda", "R", 6], ["Naukunda", "R", 6], ["Aamachhodingmo", "R", 5],
    ["Kalika", "R", 5], ["Uttargaya", "R", 5],
  ] },
  { district: "Dhading", province: "Bagmati", units: [
    ["Nilkhantha", "U", 14], ["Thakre", "R", 11], ["Benighat Rorang", "R", 10],
    ["Dhunibenshi", "U", 9], ["Gajuri", "R", 8], ["Galchhi", "R", 8],
    ["Ganga Jamuna", "R", 7], ["Jwalamukhi", "R", 7], ["Siddhalek", "R", 7],
    ["Tripurasundari", "R", 7], ["Rubi Valley", "R", 6], ["Khaniyabas", "R", 5],
    ["Netrawati Dabjong", "R", 5],
  ] },
  { district: "Nuwakot", province: "Bagmati", units: [
    ["Belkotgadhi", "U", 13], ["Bidur", "U", 13], ["Kakani", "R", 8],
    ["Shivapuri", "R", 8], ["Dupcheshwor", "R", 7], ["Likhu", "R", 6],
    ["Myagang", "R", 6], ["Tadi", "R", 6], ["Tarakeshwor", "R", 6],
    ["Kispang", "R", 5], ["Panchakanya", "R", 5], ["Suryagadhi", "R", 5],
  ] },
  { district: "Kathmandu", province: "Bagmati", units: [
    ["Kathmandu", "M", 32], ["Chandragiri", "U", 15], ["Budhanilkhantha", "U", 13],
    ["Tarakeshwor", "U", 11], ["Tokha", "U", 11], ["Kirtipur", "U", 10],
    ["Nagarjun", "U", 10], ["Dakshinkali", "U", 9], ["Gokarneshwor", "U", 9],
    ["Kageshwori Manahara", "U", 9], ["Shankharapur", "U", 9],
  ] },
  { district: "Bhaktapur", province: "Bagmati", units: [
    ["Bhaktapur", "U", 10], ["Suryabinayak", "U", 10], ["Changunarayan", "U", 9],
    ["Madhyapur Thimi", "U", 9],
  ] },
  { district: "Lalitpur", province: "Bagmati", units: [
    ["Lalitpur", "M", 29], ["Godawari", "U", 14], ["Mahalaxmi", "U", 10],
    ["Bagmati", "R", 7], ["Mahankal", "R", 6], ["Konjyosom", "R", 5],
  ] },
  { district: "Kavrepalanchok", province: "Bagmati", units: [
    ["Banepa", "U", 14], ["Panchkhal", "U", 13], ["Dhulikhel", "U", 12],
    ["Mandan Deupur", "U", 12], ["Panauti", "U", 12], ["Roshi", "R", 12],
    ["Namobuddha", "U", 11], ["Bhumlu", "R", 10], ["Chauri Deurali", "R", 9],
    ["Temal", "R", 9], ["Mahabharat", "R", 8], ["Khanikhola", "R", 7],
    ["Bethanchowk", "R", 6],
  ] },
  { district: "Ramechhap", province: "Bagmati", units: [
    ["Manthali", "U", 14], ["Khandadevi", "R", 9], ["Ramechhap", "U", 9],
    ["Doramba", "R", 7], ["Likhu Tamakoshi", "R", 7], ["Umakunda", "R", 7],
    ["Gokulganga", "R", 6], ["Sunapati", "R", 5],
  ] },
  { district: "Sindhuli", province: "Bagmati", units: [
    ["Dudhouli", "U", 14], ["Kamalamai", "U", 14], ["Tinpatan", "R", 11],
    ["Hariharpurgaghi", "R", 8], ["Golanjor", "R", 7], ["Marin", "R", 7],
    ["Sunkoshi", "R", 7], ["Phikkal", "R", 6], ["Ghyanglekha", "R", 5],
  ] },
  { district: "Makwanpur", province: "Bagmati", units: [
    ["Hetauda", "S", 19], ["Bakaiya", "R", 12], ["Thaha", "U", 12],
    ["Kailash", "R", 10], ["Bagmati", "R", 9], ["Bhimphedi", "R", 9],
    ["Manahari", "R", 9], ["Raksirang", "R", 9], ["Makawanpurgadhi", "R", 8],
    ["Indrasarowar", "R", 5],
  ] },
  { district: "Chitwan", province: "Bagmati", units: [
    ["Bharatpur", "M", 29], ["Ratnanagar", "U", 16], ["Khairahani", "U", 13],
    ["Rapti", "U", 13], ["Kalika", "U", 11], ["Madi", "U", 9],
    ["Ichchha Kamana", "R", 7],
  ] },
  { district: "Gorkha", province: "Gandaki", units: [
    ["Gorkha", "U", 14], ["Aarughat", "R", 10], ["Palungtar", "U", 10],
    ["Shahid Lakhan", "R", 9], ["Barpak Sulikot", "R", 8], ["Bhimsenthapa", "R", 8],
    ["Gandaki", "R", 8], ["Siranchowk", "R", 8], ["Chumanubri", "R", 7],
    ["Dharche", "R", 7], ["Ajirkot", "R", 5],
  ] },
  { district: "Manang", province: "Gandaki", units: [
    ["Manang Ngisyang", "R", 9], ["Nason", "R", 9], ["Chame", "R", 5],
    ["Narpa Bhumi", "R", 5],
  ] },
  { district: "Mustang", province: "Gandaki", units: [
    ["Gharpajhong", "R", 5], ["Lo Ghekar Damodarkunda", "R", 5], ["Lomanthang", "R", 5],
    ["Thasang", "R", 5], ["Varagung Muktichhetra", "R", 5],
  ] },
  { district: "Myagdi", province: "Gandaki", units: [
    ["Beni", "U", 10], ["Annapurna", "R", 8], ["Raghuganga", "R", 8],
    ["Dhawalagiri", "R", 7], ["Malika", "R", 7], ["Mangala", "R", 5],
  ] },
  { district: "Kaski", province: "Gandaki", units: [
    ["Pokhara", "M", 33], ["Madi", "R", 12], ["Annapurna", "R", 11],
    ["Machhapuchchhre", "R", 9], ["Rupa", "R", 7],
  ] },
  { district: "Lamjung", province: "Gandaki", units: [
    ["Bensishahar", "U", 11], ["Sundarbazar", "U", 11], ["Madhya Nepal", "U", 10],
    ["Rainas", "U", 10], ["Dordi", "R", 9], ["Kwhola Sothar", "R", 9],
    ["Marshyangdi", "R", 9], ["Dudhapokhari", "R", 6],
  ] },
  { district: "Tanahun", province: "Gandaki", units: [
    ["Byas", "U", 14], ["Bhanu", "U", 13], ["Shuklagandaki", "U", 12],
    ["Bhimad", "U", 9], ["Rhishing", "R", 8], ["Myagde", "R", 7],
    ["Aanbu Khaireni", "R", 6], ["Bandipur", "R", 6], ["Devghat", "R", 5],
    ["Ghiring", "R", 5],
  ] },
  { district: "Nawalpur (Nawalparasi East)", province: "Gandaki", units: [
    ["Gaidakot", "U", 18], ["Devchuli", "U", 17], ["Kawasoti", "U", 17],
    ["Madhya Bindu", "U", 15], ["Binayi Tribeni", "R", 7], ["Baudikali", "R", 6],
    ["Bulingtar", "R", 6], ["Hupsekot", "R", 6],
  ] },
  { district: "Syangja", province: "Gandaki", units: [
    ["Putalibazar", "U", 14], ["Walling", "U", 14], ["Galyang", "U", 11],
    ["Chapakot", "U", 10], ["Bhirkot", "U", 9], ["Biruwa", "R", 8],
    ["Harinas", "R", 7], ["Kaligandaki", "R", 7], ["Aandhikhola", "R", 6],
    ["Arjun Choupari", "R", 6], ["Phedikhola", "R", 5],
  ] },
  { district: "Parbat", province: "Gandaki", units: [
    ["Kushma", "U", 14], ["Phalebas", "U", 11], ["Jaljala", "R", 9],
    ["Modi", "R", 8], ["Paiyu", "R", 7], ["Bihadi", "R", 6],
    ["Mahashila", "R", 6],
  ] },
  { district: "Baglung", province: "Gandaki", units: [
    ["Baglung", "U", 14], ["Galkot", "U", 11], ["Badigad", "R", 10],
    ["Jaimuni", "U", 10], ["Dhorpatan", "U", 9], ["Kathekhola", "R", 8],
    ["Nisikhola", "R", 7], ["Tamankhola", "R", 6], ["Bareng", "R", 5],
    ["Tarakhola", "R", 5],
  ] },
  { district: "Rukum East", province: "Lumbini", units: [
    ["Putha Uttanganga", "R", 14], ["Bhoome", "R", 9], ["Sisne", "R", 8],
  ] },
  { district: "Rolpa", province: "Lumbini", units: [
    ["Rolpa", "U", 10], ["Runtigadhi", "R", 9], ["Sunil Smriti", "R", 8],
    ["Gangadev", "R", 7], ["Lungri", "R", 7], ["Sunchhahari", "R", 7],
    ["Tribeni", "R", 7], ["Madi", "R", 6], ["Pariwartan", "R", 6],
    ["Thawang", "R", 5],
  ] },
  { district: "Pyuthan", province: "Lumbini", units: [
    ["Pyuthan", "U", 10], ["Sworgadwari", "U", 9], ["Jhimaruk", "R", 8],
    ["Naubahini", "R", 8], ["Gaumukhi", "R", 7], ["Aairawati", "R", 6],
    ["Sarumarani", "R", 6], ["Mallarani", "R", 5], ["Mandavi", "R", 5],
  ] },
  { district: "Gulmi", province: "Lumbini", units: [
    ["Resunga", "U", 14], ["Musikot", "U", 9], ["Chandrakot", "R", 8],
    ["Malika", "R", 8], ["Satyawoti", "R", 8], ["Dhurkot", "R", 7],
    ["Gulmi Durbar", "R", 7], ["Kali Gandaki", "R", 7], ["Madane", "R", 7],
    ["Chhatrakot", "R", 6], ["Isma", "R", 6], ["Ruruchhetra", "R", 6],
  ] },
  { district: "Arghakhanchi", province: "Lumbini", units: [
    ["Shitaganga", "U", 14], ["Sandhikharka", "U", 12], ["Bhumikasthan", "U", 10],
    ["Malarani", "R", 9], ["Chhatradev", "R", 8], ["Panini", "R", 8],
  ] },
  { district: "Palpa", province: "Lumbini", units: [
    ["Tansen", "U", 14], ["Rampur", "U", 10], ["Baganaskali", "R", 9],
    ["Mathagadhi", "R", 8], ["Rainadevi Chhahara", "R", 8], ["Ribdikot", "R", 8],
    ["Nisdi", "R", 7], ["Purbakhola", "R", 6], ["Tinau", "R", 6],
    ["Rambha", "R", 5],
  ] },
  { district: "Parasi (Nawalparasi West)", province: "Lumbini", units: [
    ["Ramgram", "U", 18], ["Bardaghat", "U", 16], ["Sunawal", "U", 13],
    ["Pratapapur", "R", 9], ["Sarawal", "R", 7], ["Palhinandan", "R", 6],
    ["Susta", "R", 5],
  ] },
  { district: "Rupandehi", province: "Lumbini", units: [
    ["Butwal", "S", 19], ["Tilottama", "U", 17], ["Lumbini Sanskritik", "U", 13],
    ["Siddharthanagar", "U", 13], ["Devdaha", "U", 12], ["Sainamaina", "U", 11],
    ["Gaidahawa", "R", 9], ["Mayadevi", "R", 8], ["Kotahimai", "R", 7],
    ["Marchawari", "R", 7], ["Rohini", "R", 7], ["Sammarimai", "R", 7],
    ["Siyari", "R", 7], ["Suddhodhan", "R", 7], ["Om Satiya", "R", 6],
    ["Kanchan", "R", 5],
  ] },
  { district: "Kapilvastu", province: "Lumbini", units: [
    ["Kapilbastu", "U", 12], ["Krishnanagar", "U", 12], ["Banganga", "U", 11],
    ["Maharajganj", "U", 11], ["Shivaraj", "U", 11], ["Buddhabhumi", "U", 10],
    ["Mayadevi", "R", 8], ["Yasodhara", "R", 8], ["Bijayanagar", "R", 7],
    ["Shuddhodhan", "R", 6],
  ] },
  { district: "Dang", province: "Lumbini", units: [
    ["Ghorahi", "S", 19], ["Tulsipur", "S", 19], ["Lamahi", "U", 9],
    ["Rapti", "R", 9], ["Bangalachuli", "R", 8], ["Gadhawa", "R", 8],
    ["Babai", "R", 7], ["Dangisharan", "R", 7], ["Rajpur", "R", 7],
    ["Shantinagar", "R", 7],
  ] },
  { district: "Banke", province: "Lumbini", units: [
    ["Nepalganj", "S", 23], ["Kohalpur", "U", 15], ["Rapti Sonari", "R", 9],
    ["Baijanath", "R", 8], ["Khajura", "R", 8], ["Duduwa", "R", 6],
    ["Janaki", "R", 6], ["Narainapur", "R", 6],
  ] },
  { district: "Bardiya", province: "Lumbini", units: [
    ["Gulariya", "U", 12], ["Barbardiya", "U", 11], ["Rajapur", "U", 10],
    ["Badhaiyatal", "R", 9], ["Bansgadhi", "U", 9], ["Madhuwan", "U", 9],
    ["Thakurbaba", "U", 9], ["Geruwa", "R", 6],
  ] },
  { district: "Dailekh", province: "Karnali", units: [
    ["Dullu", "U", 13], ["Narayan", "U", 11], ["Aathbis", "U", 9],
    ["Chamunda Bindrasaini", "U", 9], ["Gurans", "R", 8], ["Naumule", "R", 8],
    ["Bhagawatimai", "R", 7], ["Bhairabi", "R", 7], ["Dungeshwor", "R", 6],
    ["Mahabu", "R", 6], ["Thantikandh", "R", 6],
  ] },
  { district: "Dolpa", province: "Karnali", units: [
    ["Thulibheri", "U", 11], ["Tripurasundari", "U", 11], ["Mudkechula", "R", 9],
    ["Shey Phoksundo", "R", 9], ["Kaike", "R", 7], ["Chharka Tangsong", "R", 6],
    ["Dolpo Buddha", "R", 6], ["Jagadulla", "R", 6],
  ] },
  { district: "Humla", province: "Karnali", units: [
    ["Sarkegad", "R", 8], ["Simkot", "R", 8], ["Adanchuli", "R", 6],
    ["Chankheli", "R", 6], ["Namkha", "R", 6], ["Kharpunath", "R", 5],
    ["Tanjakot", "R", 5],
  ] },
  { district: "Jajarkot", province: "Karnali", units: [
    ["Bheri Malika", "U", 13], ["Chhedagad", "U", 13], ["Nalgad", "U", 13],
    ["Junichande", "R", 11], ["Barekot", "R", 9], ["Kuse", "R", 9],
    ["Shivalaya", "R", 9],
  ] },
  { district: "Jumla", province: "Karnali", units: [
    ["Chandannath", "U", 10], ["Tila", "R", 9], ["Kanaka Sundari", "R", 8],
    ["Tatopani", "R", 8], ["Hima", "R", 7], ["Patarasi", "R", 7],
    ["Sinja", "R", 6], ["Guthichaur", "R", 5],
  ] },
  { district: "Kalikot", province: "Karnali", units: [
    ["Khandachakra", "U", 11], ["Tilagupha", "U", 11], ["Naraharinath", "R", 9],
    ["Pachal Jharana", "R", 9], ["Palata", "R", 9], ["Raskot", "U", 9],
    ["Sanni Tribeni", "R", 9], ["Shuva Kalika", "R", 8], ["Mahawai", "R", 7],
  ] },
  { district: "Mugu", province: "Karnali", units: [
    ["Chhayanath Rara", "U", 14], ["Khatyad", "R", 11], ["Soru", "R", 11],
    ["Mugumakarmarog", "R", 9],
  ] },
  { district: "Rukum West", province: "Karnali", units: [
    ["Aathabisakot", "U", 14], ["Chaurjahari", "U", 14], ["Musikot", "U", 14],
    ["Sanibheri", "R", 11], ["Banphikot", "R", 10], ["Tribeni", "R", 10],
  ] },
  { district: "Salyan", province: "Karnali", units: [
    ["Sharada", "U", 15], ["Bagachour", "U", 12], ["Banagad Kupinde", "U", 12],
    ["Chhatreshwori", "R", 7], ["Kalimati", "R", 7], ["Kumakh", "R", 7],
    ["Darma", "R", 6], ["Kapurkot", "R", 6], ["Tribeni", "R", 6],
    ["Siddha Kumakh", "R", 5],
  ] },
  { district: "Surkhet", province: "Karnali", units: [
    ["Simta", "R", 0], ["Chingad", "R", 0], ["Lekabeshi", "U", 0],
    ["Gurbhakot", "U", 0], ["Bheriganga", "U", 0], ["Birendranagar", "U", 0],
    ["Barahatal", "R", 0], ["Panchapuri", "U", 0], ["Chaukune", "R", 0],
  ] },
  { district: "Bajura", province: "Sudurpashchim", units: [
    ["Himali", "R", 0], ["Gaumul", "R", 0], ["Budhinanda", "U", 0],
    ["Swamikartik Khapar", "R", 0], ["Jagannath", "R", 0], ["Badimalika", "U", 0],
    ["Khaptad Chhededaha", "R", 0], ["Budhiganga", "U", 0], ["Tribeni", "U", 0],
  ] },
  { district: "Bajhang", province: "Sudurpashchim", units: [
    ["Saipal", "R", 0], ["Bungal", "U", 0], ["Surma", "R", 0],
    ["Talkot", "R", 0], ["Masta", "R", 0], ["Jayaprithbi", "U", 0],
    ["Chhabis Pathibhara", "R", 0], ["Durgathali", "R", 0], ["Kedarsyun", "R", 0],
    ["Bitthadchir", "R", 0], ["Thalara", "R", 0], ["Khaptad Chhanna", "R", 0],
  ] },
  { district: "Darchula", province: "Sudurpashchim", units: [
    ["Byas", "R", 0], ["Duhun", "R", 0], ["Mahakali", "U", 0],
    ["Naugad", "R", 0], ["Apihimal", "R", 0], ["Marma", "R", 0],
    ["Shailyashikhar", "U", 0], ["Malikarjun", "R", 0], ["Lekam", "R", 0],
  ] },
  { district: "Baitadi", province: "Sudurpashchim", units: [
    ["Dilasaini", "R", 0], ["Dogada Kedar", "R", 0], ["Puchaundi", "U", 0],
    ["Surnaya", "R", 0], ["Dasharathchand", "U", 0], ["Pancheshwor", "R", 0],
    ["Shivanath", "R", 0], ["Melauli", "U", 0], ["Patan", "U", 0],
    ["Sigas", "R", 0],
  ] },
  { district: "Dadeldhura", province: "Sudurpashchim", units: [
    ["Nawadurga", "R", 0], ["Amargadhi", "U", 0], ["Ajayameru", "R", 0],
    ["Bhageshwor", "R", 0], ["Parashuram", "U", 0], ["Aalital", "R", 0],
    ["Ganyapdhura", "R", 0],
  ] },
  { district: "Doti", province: "Sudurpashchim", units: [
    ["Purbichouki", "R", 0], ["Sayal", "R", 0], ["Aadarsha", "R", 0],
    ["Shikhar", "U", 0], ["Dipayal Silgadhi", "U", 0], ["K.I. Singh", "R", 0],
    ["Bogatan Phudsil", "R", 0], ["Badi Kedar", "R", 0], ["Jorayal", "R", 0],
  ] },
  { district: "Achham", province: "Sudurpashchim", units: [
    ["Panchdebal Binayak", "U", 0], ["Ramaroshan", "R", 0], ["Mellekh", "R", 0],
    ["Sanphebagar", "U", 0], ["Chaurpati", "R", 0], ["Mangalsen", "U", 0],
    ["Bannigadhi Jayagadh", "R", 0], ["Kamal Bazar", "U", 0], ["Dhakari", "R", 0],
    ["Turmakhand", "R", 0],
  ] },
  { district: "Kailali", province: "Sudurpashchim", units: [
    ["Mohanyal", "R", 0], ["Chure", "R", 0], ["Godawari", "U", 0],
    ["Gauriganga", "U", 0], ["Ghodaghodi", "U", 0], ["Bardagoriya", "R", 0],
    ["Lamki Chuha", "U", 0], ["Janaki", "R", 0], ["Joshipur", "R", 0],
    ["Tikapur", "U", 0], ["Bhajani", "U", 0], ["Kailari", "R", 0],
    ["Dhangadhi", "S", 0],
  ] },
  { district: "Kanchanpur", province: "Sudurpashchim", units: [
    ["Krishnapur", "U", 0], ["Shuklaphanta", "U", 0], ["Bedkot", "U", 0],
    ["Bhimdatta", "U", 0], ["Dodhara Chandani", "U", 0], ["Laljhadi", "R", 0],
    ["Punarbas", "U", 0], ["Belouri", "U", 0], ["Beldandi", "R", 0],
  ] },
];

const SUFFIX: Record<Row[1], string> = {
  M: ' Metropolitan City',
  S: ' Sub-Metropolitan City',
  U: ' Municipality',
  R: ' Rural Municipality',
};

const fullName = (r: Row) => r[0] + SUFFIX[r[1]];

export const NEPAL_DISTRICTS: DistrictData[] = RAW.map((d) => ({
  district: d.district,
  province: d.province,
  localUnits: {
    metroSubMetro: d.units.filter((u) => u[1] === 'M' || u[1] === 'S').map(fullName),
    municipalities: d.units.filter((u) => u[1] === 'U' || u[1] === 'R').map(fullName),
  },
}));

export const DISTRICT_NAMES = NEPAL_DISTRICTS.map((d) => d.district).sort((a, b) => a.localeCompare(b));

// Lookup tables built once: district -> (local unit -> ward count)
const BY_DISTRICT = new Map<string, Map<string, number>>();
const DISTRICT_KEY = new Map<string, string>();
for (const d of RAW) {
  const m = new Map<string, number>();
  for (const u of d.units) m.set(fullName(u), u[2]);
  BY_DISTRICT.set(d.district, m);
  DISTRICT_KEY.set(d.district.toLowerCase(), d.district);
}

const findDistrict = (name: string): Map<string, number> | undefined => {
  const key = DISTRICT_KEY.get((name || '').toLowerCase().trim());
  return key ? BY_DISTRICT.get(key) : undefined;
};

/** True when the ward count of this local level is verified (known). */
export const hasVerifiedWards = (district: string, unitName: string): boolean => {
  const n = findDistrict(district)?.get((unitName || '').trim());
  return !!n && n > 0;
};

/** Ward numbers (1..N) of one local level of one district. Unknown counts offer 1-35. */
export const getWardsForLocalUnit = (district: string, unitName: string): number[] => {
  const n = findDistrict(district)?.get((unitName || '').trim()) || 0;
  const total = n > 0 ? n : 35;
  return Array.from({ length: total }, (_, i) => i + 1);
};

/**
 * Normalizes a local unit name to its full official classification
 * (Metropolitan City / Sub-Metropolitan City / Municipality / Rural Municipality).
 */
export const formatLocalUnitName = (name: string): string => {
  const trimmed = (name || '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower.includes('sub-metropolitan')) return lower.includes('city') ? trimmed : `${trimmed} City`;
  if (lower.includes('metropolitan')) return lower.includes('city') ? trimmed : `${trimmed} City`;
  if (lower.includes('municipality')) return trimmed;
  return `${trimmed} Rural Municipality`;
};

/** All local levels of ONE district, a-z. Returns [] for an unknown district. */
export const getSortedLocalUnits = (districtName: string): string[] => {
  const m = findDistrict(districtName);
  if (!m) return [];
  return Array.from(m.keys()).sort((a, b) => a.localeCompare(b));
};

/**
 * Makes a previously saved municipality valid for the given district.
 * Returns the exact official option, or '' when it does not belong to that district.
 * Old saved names such as "Hatuwagadhi" or "Bhojpur Municipality" are matched by name.
 */
export const resolveLocalUnit = (district: string, saved: string): string => {
  const units = getSortedLocalUnits(district);
  const s = (saved || '').trim().toLowerCase();
  if (!s) return '';
  const exact = units.find((u) => u.toLowerCase() === s);
  if (exact) return exact;
  const base = (x: string) =>
    x.toLowerCase().replace(/\b(metropolitan city|sub-metropolitan city|rural municipality|municipality|gaunpalika|nagarpalika)\b/g, '').replace(/\s+/g, ' ').trim();
  const sb = base(saved);
  const hits = units.filter((u) => base(u) === sb);
  return hits.length === 1 ? hits[0] : hits.find((u) => u.toLowerCase() === formatLocalUnitName(saved).toLowerCase()) || '';
};

/** Province of a district ('' when unknown). */
export const getProvinceForDistrict = (district: string): string =>
  NEPAL_DISTRICTS.find((d) => d.district.toLowerCase() === (district || '').toLowerCase().trim())?.province || '';
