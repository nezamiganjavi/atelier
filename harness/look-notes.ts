// Invented notes for looking at a theme with: a board with tags, colours and lists, and the weave of a story.
import { NoteStyle } from "../src/board";
import { WeaveModel } from "../src/weavemodel";

export const LOOK_NOTES: Array<{ title: string; body: string; style?: NoteStyle }> = [
	{ title: "Pack for the cabin", body: "- [x] Stove fuel\n- [x] The big pot\n- [ ] Wool socks, two pairs\n- [ ] Playing cards\n- [ ] Lamp batteries\n- [ ] Matches\n\n#trips", style: { pinned: true } },
	{ title: "Untitled 1", body: "Odile has the key until Friday.\n\n#people", style: { pinned: true, color: "sand" } },
	{ title: "Chapter nine", body: "She reads the letter aloud.\n\n#writing", style: { pinned: true } },
	{ title: "Chapter three is really two chapters", body: "Everything before the 1931 survey is about who drew the maps. Everything after is about who was allowed to use them. I keep writing bridges between the halves because they do not belong together, and those bridges are the only dull pages in the whole book. Cut all three of them.\n\n#thesis" },
	{ title: "Untitled 2", body: "The library had a tide. Everyone knew when to lift their feet.\n\n#dreams", style: { color: "dusk" } },
	{ title: "Weeknight dan dan", body: "Fry the pork hard until it catches. Sesame paste, soy, black vinegar and chilli oil go in the bowl first, then a ladle of noodle water to loosen it. Drop the greens in at the very end, off the heat.\n\n#kitchen" },
	{ title: "Books out on loan", body: "- Stoner, to Priya\n- The Summer Book, to Marek\n- Pnin, to Dad\n\n#reading" },
	{ title: "What the ferryman said", body: "That the river has moved twice since his father had the boat, and both times it took the same field. He keeps the old landing painted anyway. People still walk down to it, he says, and stand there looking across at the wrong bank for a good long while.\n\nAsk him which year. He said it was the one with the geese.\n\n#thesis #people" },
	{ title: "January", body: "Rent 940\nElectricity 61\nTrain pass 78\nDentist 45\n\n#house", style: { color: "fog" } },
	{ title: "Letters to answer", body: "- [x] Lena\n- [ ] The bank\n- [ ] The man who has our ladder\n\n#people" },
	{ title: "Nana turns 82 on the 14th", body: "Lemon cake, not carrot.\n\n#people", style: { color: "coral" } },
	{ title: "Plant out on Sunday", body: "- [x] Thyme\n- [ ] Chives\n- [ ] The sulking rosemary\n\n#garden", style: { color: "mint" } },
	{ title: "The word for it", body: "## In Danish\nThere is a word for the light that comes off snow after the sun has gone.\n\nThere is *no* word for the person who tells you about it at a party.\n\n#writing/scraps #reading" },
	{ title: "Paint for the hall", body: "Not white. Not the other white.\n\n#house", style: { color: "sage", wallpaper: "hills" } },
	{ title: "Žofie's address", body: "Náměstí 14, third floor, the bell is broken so shout.\n\n#people" },
	{ title: "Untitled 3", body: "", style: undefined },
	{ title: "Bread, second try", body: "- 500 g flour, 350 g water\n- Longer in the fridge\n- Do not open the oven to look\n\n#kitchen", style: { color: "peach" } },
	{ title: "Storm windows", body: "Measure twice, the left one is not square. Ask Ilya for the long ladder.\n\n#house", style: { color: "storm" } },
	{ title: "Что сказать", body: "Спросить про старую карту.\n\n#thesis", style: { color: "blossom" } },
	{ title: "Seed order", body: "Broad beans, two kinds of kale, no courgettes this year whatever they say.\n\n#garden", style: { color: "clay" } },
];

const story = (names: string) => names.split("|").map((x) => x.split("::"));
const SCENES: Array<{ name: string; beats: string[][]; sides?: Record<number, { left?: string[]; right?: string[] }>; loose?: string[][] }> = [
	{ name: "The notary", beats: story("The second signature::Mireille signs where the pencil cross is.|Nobody brought a pen|Coffee from a machine|Stairs, not the lift") },
	{
		name: "Under the pines",
		beats: story("She gets there first::Mireille parks where their father always parked, then thinks better of it and moves the car.|The table is still out::Nobody brought it in after the funeral. Pine needles have filled the gaps between the boards, and one chair is pushed back as if somebody only went in for the bread.|2027-01-02T10_00_00::“You could have rung.”\n“I did. I rang the house.”|Lunch::Yanis has bought everything their father was not allowed to eat. They finish the lot, and the only thing anyone says is pass the salt.|The line::He draws it with a stick, from the step to the biggest pine. Kitchen on her side, sea on his. She asks who gets the stairs.|She stays the night::On the sofa, in her coat, because the beds belong to somebody now."),
		sides: { 0: { left: ["2027-01-02T10_00_01", "He only says Dad to the boat.", "sand"] }, 1: { right: ["Four o'clock light", "Orange, but only on the trunks."] }, 3: { right: ["2027-01-02T10_00_02", "Cicadas stop when a car door shuts, and start again too soon.", "coral"] }, 4: { left: ["Whose is whose", "Kitchen: Mireille. Stairs: nobody."] } },
		loose: story("The wasp::It goes for the jam first, and then for Yanis.|Who has the keys::Each of them is sure the other does.|A swim before coffee::Mireille goes alone and mentions it at lunch.::fog|The radio::Still tuned to the shipping forecast.|His hat on the hook::Nobody moves it, and nobody says so.|Next door's dog::Knows them both, prefers the one with ham."),
	},
	{ name: "The man from the agency", beats: story("He counts the windows|Shoes off|What he calls the view|The word charming|Damp|Yanis offers a fig|A number on a card|Nobody shakes hands|The gate") },
	{ name: "Yanis paints his half", beats: story("Blue, of course|Where the brush stops|Newspaper on the floor|One good shirt|Colette looks in|The other blue|It dries darker") },
	{ name: "August, both families", beats: story("Eleven for lunch|The children do not know|A bed too few|Fireworks|Nobody sleeps|The tent|Rain at last"), sides: { 0: { left: ["Count the chairs", "There are nine."] } } },
	{ name: "The stairs", beats: story("Measured|Measured again|The carpenter laughs") },
	{ name: "The offer", beats: story("Read twice|In the drawer|She tells him|He knew") },
	{ name: "Last page", beats: story("The gulls|A key in an envelope|The table goes in") },
];
const BASKET = story("2027-01-02T10_00_03::Nobody tells you how much of it is paperwork.|At the notary's::Eleven chairs and one magazine, about boats. Mireille reads it twice.|What the boat was called::Nobody agrees. It has been painted over three times.::sage|Their father at forty::Asleep in the boat, shoes on the jetty.|Ending, maybe: they sell the stairs|What Colette wants::The terrace, since 1974. She says so before she says hello.|The second set of keys::In the tin, under the fishing licence.|A word for it::Indivision: to own a thing together and agree on none of it.|What next door heard::Two people laughing, then a door, then one person laughing.|The bill for the roof::Split in two, paid by neither.|Yanis on the phone::He takes the call in the lane, where the signal is bad.");

/** The story as notes, laid out in a weave. */
export function lookWeave(): { title: string; bodies: Record<string, string>; colors: Record<string, string>; model: WeaveModel } {
	const bodies: Record<string, string> = {}, colors: Record<string, string> = {};
	let n = 0;
	const item = ([title, body = "", color = ""]: string[]) => {
		bodies[title] = body;
		if (color) colors[title] = color;
		return { id: "x" + n++, link: title };
	};
	const model: WeaveModel = {
		thread: "Thread",
		lanes: [{ id: "left", name: "Keep in mind", side: "L" }, { id: "right", name: "Texture", side: "R" }],
		basket: BASKET.map(item),
		scenes: SCENES.map((s, i) => ({
			id: "s" + i, name: s.name, collapsed: i !== 1 && i !== 4,
			beats: s.beats.map((b, k) => {
				const at = s.sides?.[k];
				return { item: item(b), sides: { ...(at?.left ? { left: [item(at.left)] } : {}), ...(at?.right ? { right: [item(at.right)] } : {}) } };
			}),
			loose: (s.loose ?? []).map(item),
		})),
	};
	return { title: "Half a House", bodies, colors, model };
}

/** Another board of invented notes: nearly all plain and full of text, long tag names, six pinned, a few colours, one picture. */
const T = "\n\n#lanternkeeper";
const P = "\n\n#fieldnotes";
export const PLAIN_NOTES: typeof LOOK_NOTES = [
	{ title: "Harbour scenes", body: "Fog, then bells" + T, style: { pinned: true } },
	{ title: "Voice", body: "Second person?" + T, style: { pinned: true } },
	{ title: "To cut", body: "The whole regatta" + T, style: { pinned: true } },
	{ title: "Nobody in this town ever says what the light is for", body: T, style: { pinned: true, color: "dusk", wallpaper: "grid" } },
	{ title: "The keeper", body: "Counts steps out loud. Has never once been asked why, and is a little hurt by it.\n\nKeeps two watches, both wrong." + T, style: { pinned: true, color: "sage", wallpaper: "aurora" } },
	{ title: "Borrowed lines", body: "- [ ] The tide keeps a diary and never once reads it back\n- [ ] Nobody drowns in a harbour, they only get talked about\n- [ ] A rope is a long time spent agreeing\n- [ ] Page 212 is outrageous\n- [ ] I was somebody else on that boat, and he owes me money\n\n#traits", style: { pinned: true, color: "sand", wallpaper: "leaves" } },
	{ title: "Ines on the breakwater", body: "She walks to the end because it is the only straight line in town. Everyone else assumes a reason: a man, a boat, a loss.\n\nThe truth is she likes having to turn around." + T },
	{ title: "The bell is a character", body: "It should be late in the first chapter, early in the third, and exactly on time only once, when nobody is there to hear it. Let the reader notice before the keeper does.\n\nDo not explain it. If somebody has to explain it, the scene around it is not working yet." + T },
	{ title: "Low tide", body: "![[wheat.jpg]]\n\nThe field behind the slipway, just before the wind got up." + P },
	{ title: "What the pilot boat men talk about", body: "Diesel. The price of rope. Whose nephew has moved back and why he says he has. Never the weather, which surprised me, until one of them said talking about it is how you get it.\n\nThey fall silent when the ferry passes. All of them, every time, and nobody remarks on it." + P },
	{ title: "2026-12-20T08_10_00", body: "The sea does not repeat itself, it insists." + T },
	{ title: "Structure, again", body: "Three parts, and the middle one is told backwards. Start with the lamp already out and work back to the evening someone decided to let it go out.\n\nPart one is everybody's guess. Part three is the ledger, which has been lying in plain sight since the second page." + T },
	{ title: "Ferry timetable", body: "- [x] Winter hours\n- [ ] Does the 6:40 still run\n- [ ] Ask about the dog" + P },
	{ title: "Overheard at the chandlery", body: "“It's not broken, it's resting.”\n\n“You said that about your marriage.”\n\n“And was I wrong?”" + P },
	{ title: "Ines and the inspector", body: "He asks how long the lamp was out. She says she was asleep. He writes that down, looks at her boots, which are wet, and writes nothing else.\n\nBoth of them know. It is the politest scene in the book and should be the most frightening." + T + " #dialogue" },
	{ title: "Words for grey", body: "Pewter, gull, ash, slate, dishwater, the inside of a mussel shell. Give each of them to one person and never swap." + T },
	{ title: "A better reason for the fog", body: "Right now it is there because I want it. It should be there because the town needs it, once a year, to forgive itself." + T },
	{ title: "Dentist", body: "Thursday 9:15" },
	{ title: "The ledger", body: "Entries get shorter as the winter goes on. By February there is only a date and a tick. In March the ticks lean over.\n\nThe one long entry is about a bird that sat on the rail for an hour, and it is the only time the keeper writes the word we.\n\nHe never corrects anything. If a ship was late it stays late, and if he was wrong about the wind he is wrong in ink." + T },
	{ title: "Things the town will not sell you", body: "A map with the old channel on it. A straight answer. Candles, in August.\n\nEverything else is in the window with a price turned face down." + T },
	{ title: "On second person", body: "It works for the storm because in a storm there is nobody else. It does not work for the kitchen, where there are always too many people and one of them is Aunt Pell.\n\nTry the storm alone and see whether anyone misses it elsewhere." + T + " #craft" },
	{ title: "Aunt Pell", body: "Reads the paper from the back. Has outlived three clocks. Knew about the lamp from the first night and has been waiting, with great enjoyment, for someone to ask her." + T },
	{ title: "The storm chapter should not have a storm in it", body: T },
	{ title: "Walk to the point", body: "Two hours there, one back, which nobody can account for. Heather, then gorse, then nothing. A bench with no view, facing inland, and a plaque worn completely smooth." + P },
	{ title: "The last page", body: "She climbs up. She does not light it. She cleans the glass, all of it, the way he showed her, and goes down again.\n\nIn the morning someone else will have to decide, and the book is over before we learn who." + T },
	{ title: "Smells", body: "Tar, wet wool, oranges from the ferry café, hot dust on the lamp." + T },
	{ title: "Shopping", body: "- [ ] Lentils\n- [ ] Lemons\n- [x] Bin bags\n- [ ] Good butter" },
	{ title: "Why the keeper stays", body: "Not duty. He tried to leave once, got as far as the mainland station, and found that everyone there was walking at the wrong speed.\n\nHe has never told this to anyone and will tell it to the inspector, who does not write it down.\n\nThe town has its own version, with a woman in it. There is always a woman in it." + T },
	{ title: "2026-12-11T21_40_00", body: "Everyone is somebody's weather." + T },
	{ title: "Letter that is never sent", body: "It is found in the oil store, folded into the shape of a boat. It says sorry, but not what for. It is addressed to the whole town, with the correct postage." + T },
	{ title: "Chapter lengths", body: "One, 4,200 words\nTwo, 3,900\nThree, 7,100 (no)\nFour, 2,600" + T },
	{ title: "Notes from the museum", body: "The old lens weighs more than a car and could be turned with one finger, because it floats on mercury. The keepers went quietly mad and nobody connected the two for a hundred years.\n\nThe guide said this cheerfully, with one finger on the lens." + P },
	{ title: "Ines, age nine", body: "She holds the door for a wave." + T },
	{ title: "Titles", body: "The Lantern Keeper\nA Light for Nobody\nMercury\nWhat the Light Is For" + T },
	{ title: "The inspector's hotel", body: "Room four, over the kitchen. He can hear everything they say about him and corrects it, softly, to the wallpaper." + T },
	{ title: "Question for the reader group", body: "At what point did you know? If anybody says before the ledger, the oil can in chapter two has to go." + T },
];
