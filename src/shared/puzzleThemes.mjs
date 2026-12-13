/**
 * Puzzle themes of the "Thử thách" section (#/learn/puzzles), as on lichess.org/training/themes:
 * names and descriptions in Vietnamese and English, from the Lichess translations
 * (OpenSource/lila-master/translation/{source,dest/vi-VN}/puzzleTheme.xml) and the categories of
 * modules/puzzle/src/main/PuzzleTheme.scala. "mix" is every puzzle.
 * Built from those files (the Vietnamese texts are the Lichess translators' work).
 */
export const PUZZLE_THEMES = {
  "mix": {
    "name": {
      "vi": "Phối hợp nhịp nhàng",
      "en": "Healthy mix"
    },
    "desc": {
      "vi": "Mỗi thứ một chút. Bạn không biết được thứ gì đang chờ mình, vậy nên bạn cần phải sẵn sàng cho mọi thứ! Như một ván cờ thật vậy!",
      "en": "A bit of everything. You don't know what to expect, so be ready for anything! Just like in real games."
    }
  },
  "opening": {
    "name": {
      "vi": "Khai cuộc",
      "en": "Opening"
    },
    "desc": {
      "vi": "Chiến thuật trong phần mở đầu của ván cờ.",
      "en": "A tactic during the first phase of the game."
    }
  },
  "middlegame": {
    "name": {
      "vi": "Trung cuộc",
      "en": "Middlegame"
    },
    "desc": {
      "vi": "Chiến thuật trong giai đoạn thứ hai của ván cờ.",
      "en": "A tactic during the second phase of the game."
    }
  },
  "endgame": {
    "name": {
      "vi": "Tàn cuộc",
      "en": "Endgame"
    },
    "desc": {
      "vi": "Chiến thuật trong phần kết thúc của ván cờ.",
      "en": "A tactic during the last phase of the game."
    }
  },
  "rookEndgame": {
    "name": {
      "vi": "Tàn cuộc Xe",
      "en": "Rook endgame"
    },
    "desc": {
      "vi": "Một thế cờ tàn chỉ có xe và tốt.",
      "en": "An endgame with only rooks and pawns."
    }
  },
  "bishopEndgame": {
    "name": {
      "vi": "Cờ tàn tượng",
      "en": "Bishop endgame"
    },
    "desc": {
      "vi": "Một thế cờ tàn chỉ có tượng và tốt.",
      "en": "An endgame with only bishops and pawns."
    }
  },
  "pawnEndgame": {
    "name": {
      "vi": "Tàn cuộc tốt",
      "en": "Pawn endgame"
    },
    "desc": {
      "vi": "Một thế cờ tàn chỉ có quân tốt.",
      "en": "An endgame with only pawns."
    }
  },
  "knightEndgame": {
    "name": {
      "vi": "Tàn cuộc Mã",
      "en": "Knight endgame"
    },
    "desc": {
      "vi": "Một thế cờ tàn chỉ có mã và tốt.",
      "en": "An endgame with only knights and pawns."
    }
  },
  "queenEndgame": {
    "name": {
      "vi": "Tàn cuộc Hậu",
      "en": "Queen endgame"
    },
    "desc": {
      "vi": "Một thế cờ tàn chỉ có hậu và tốt.",
      "en": "An endgame with only queens and pawns."
    }
  },
  "queenRookEndgame": {
    "name": {
      "vi": "Hậu và Xe",
      "en": "Queen and Rook"
    },
    "desc": {
      "vi": "Một thế cờ tàn chỉ có hậu, xe và tốt.",
      "en": "An endgame with only queens, rooks and pawns."
    }
  },
  "advancedPawn": {
    "name": {
      "vi": "Tốt thông xa",
      "en": "Advanced pawn"
    },
    "desc": {
      "vi": "Một quân tốt của bạn có thể đe dọa phong cấp đang nằm sâu bên trong thế trận của đối thủ.",
      "en": "One of your pawns is deep into the opponent position, maybe threatening to promote."
    }
  },
  "attackingF2F7": {
    "name": {
      "vi": "Tấn công ô f2 hoặc f7",
      "en": "Attacking f2 or f7"
    },
    "desc": {
      "vi": "Một đòn tấn công nhằm vào quân tốt f2 hay f7, ví dụ như trong khai cuộc Fried Liver Attack.",
      "en": "An attack focusing on the f2 or f7 pawn, such as in the fried liver opening."
    }
  },
  "capturingDefender": {
    "name": {
      "vi": "Ăn quân phòng thủ",
      "en": "Capture the defender"
    },
    "desc": {
      "vi": "Loại bỏ một quân cực kỳ quan trọng đối với việc bảo vệ một quân cờ khác, khiến cho quân cờ hiện không được bảo vệ có thể bị ăn vào một nước sau đó.",
      "en": "Removing a piece that is critical to defence of another piece, allowing the now undefended piece to be captured on a following move."
    }
  },
  "discoveredAttack": {
    "name": {
      "vi": "Tấn công mở",
      "en": "Discovered attack"
    },
    "desc": {
      "vi": "Đi một quân cờ đang chặn giữa đường tấn công của một quân đánh xa khác (ví dụ như đi một quân mã khỏi đường tấn công của quân xe).",
      "en": "Moving a piece (such as a knight), that previously blocked an attack by a long range piece (such as a rook), out of the way of that piece."
    }
  },
  "doubleCheck": {
    "name": {
      "vi": "Chiếu đôi",
      "en": "Double check"
    },
    "desc": {
      "vi": "Chiếu bằng hai quân một lúc, là kết quả của một đòn tấn công mở khi mà cả quân đứng sau và quân chặn đường đều tấn công vua đối phương.",
      "en": "Checking with two pieces at once, as a result of a discovered attack where both the moving piece and the unveiled piece attack the opponent's king."
    }
  },
  "exposedKing": {
    "name": {
      "vi": "Vua bị hở",
      "en": "Exposed king"
    },
    "desc": {
      "vi": "Một đòn chiến thuật bao gồm một quân vua với ít quân bảo vệ quanh quân vua đó, thường dẫn tới chiếu hết.",
      "en": "A tactic involving a king with few defenders around it, often leading to checkmate."
    }
  },
  "fork": {
    "name": {
      "vi": "Tấn công đôi",
      "en": "Fork"
    },
    "desc": {
      "vi": "Một nước đi trong đó một quân cờ tấn công đồng thời hai hoặc nhiều quân cờ của đối thủ.",
      "en": "A move where a piece attacks two or more opposing pieces simultaneously."
    }
  },
  "hangingPiece": {
    "name": {
      "vi": "Quân bị treo",
      "en": "Hanging piece"
    },
    "desc": {
      "vi": "Một chiến thuật liên quan đến quân cờ của đối phương không được phòng thủ hoặc phòng thủ không đủ dẫn tới việc có thể ăn quân cờ đấy.",
      "en": "A tactic involving an opponent piece being undefended or insufficiently defended and free to capture."
    }
  },
  "kingsideAttack": {
    "name": {
      "vi": "Tấn công cánh vua",
      "en": "Kingside attack"
    },
    "desc": {
      "vi": "Tấn công vua đối phương sau khi họ nhập thành cánh vua.",
      "en": "An attack of the opponent's king, after they castled on the king side."
    }
  },
  "pin": {
    "name": {
      "vi": "Ghim",
      "en": "Pin"
    },
    "desc": {
      "vi": "Một chiến thuật khiến một quân cờ không thể di chuyển mà không để lộ mục tiêu là quân cờ đằng sau nó với giá trị lớn hơn.",
      "en": "A tactic involving pins, where a piece is unable to move without revealing an attack on a higher value piece."
    }
  },
  "queensideAttack": {
    "name": {
      "vi": "Tấn công cánh hậu",
      "en": "Queenside attack"
    },
    "desc": {
      "vi": "Tấn công vua đối phương sau khi họ nhập thành cánh hậu.",
      "en": "An attack of the opponent's king, after they castled on the queen side."
    }
  },
  "sacrifice": {
    "name": {
      "vi": "Thí quân",
      "en": "Sacrifice"
    },
    "desc": {
      "vi": "Một chiến thuật liên quan đến việc từ bỏ quân trong thời gian ngắn, để giành lại lợi thế sau một chuỗi nước đi bắt buộc.",
      "en": "A tactic involving giving up material in the short-term, to gain an advantage again after a forced sequence of moves."
    }
  },
  "skewer": {
    "name": {
      "vi": "Đòn xiên",
      "en": "Skewer"
    },
    "desc": {
      "vi": "Một mô típ liên quan tới việc một quân cờ có giá trị cao bị tấn công buộc phải di chuyển khỏi vị trí, dẫn tới một quân cờ giá trị thấp hơn ở phía sau bị tấn công hoặc ăn, ngược lại so với ghim.",
      "en": "A motif involving a high value piece being attacked, moving out the way, and allowing a lower value piece behind it to be captured or attacked, the inverse of a pin."
    }
  },
  "trappedPiece": {
    "name": {
      "vi": "Quân bị kẹt",
      "en": "Trapped piece"
    },
    "desc": {
      "vi": "Một quân cờ không thể thoát khỏi việc bị ăn vì nó bị giới hạn các nước đi.",
      "en": "A piece is unable to escape capture as it has limited moves."
    }
  },
  "attraction": {
    "name": {
      "vi": "Thu hút",
      "en": "Attraction"
    },
    "desc": {
      "vi": "Việc đổi quân hoặc thí quân thu hút hoặc ép buộc một quân đối phương đến một ô nhằm tạo một đòn chiến thuật.",
      "en": "An exchange or sacrifice encouraging or forcing an opponent piece to a square that allows a follow-up tactic."
    }
  },
  "clearance": {
    "name": {
      "vi": "Dọn đường",
      "en": "Clearance"
    },
    "desc": {
      "vi": "Một nước đi, thường đi kèm nhịp độ dùng để dọn đường một ô, cột hay đường chéo cho một đòn chiến thuật sắp tới.",
      "en": "A move, often with tempo, that clears a square, file or diagonal for a follow-up tactical idea."
    }
  },
  "collinearMove": {
    "name": {
      "vi": "Nước cờ cộng tuyến",
      "en": "Collinear move"
    },
    "desc": {
      "vi": "Hai quân cờ đối diện nhau, và một quân di chuyển dọc theo đường tấn công mà không bắt được quân cờ đối phương.",
      "en": "Two opposing pieces face each other, and one slides along the line of attack without capturing the enemy piece."
    }
  },
  "discoveredCheck": {
    "name": {
      "vi": "Đòn chiếu mở",
      "en": "Discovered check"
    },
    "desc": {
      "vi": "Đi một quân để lộ ra quân cờ tấn công đang ẩn núp, điều này thường dẫn đến lợi thế quyết định.",
      "en": "Move a piece to reveal a check from a hidden attacking piece, which often leads to a decisive advantage."
    }
  },
  "defensiveMove": {
    "name": {
      "vi": "Nước cờ phòng thủ",
      "en": "Defensive move"
    },
    "desc": {
      "vi": "Một nước đi hoặc chuỗi nước đi chính xác cần để tránh mất quân hoặc một lợi thế khác.",
      "en": "A precise move or sequence of moves that is needed to avoid losing material or another advantage."
    }
  },
  "deflection": {
    "name": {
      "vi": "Đánh lạc hướng",
      "en": "Deflection"
    },
    "desc": {
      "vi": "Một nước đi đánh lạc hướng một quân đối phương khỏi một nhiệm vụ nó đang làm, chẳng hạn như bảo vệ một ô trọng điểm. Còn được gọi là \"quá tải\".",
      "en": "A move that distracts an opposing piece from another duty that it performs, such as guarding a key square. Sometimes also called \"overloading\"."
    }
  },
  "interference": {
    "name": {
      "vi": "Can thiệp",
      "en": "Interference"
    },
    "desc": {
      "vi": "Di chuyển một quân cờ giữa hai quân cờ đối thủ để một hoặc cả hai quân cờ đối thủ không bị cản trở, chẳng hạn như một quân Mã trên ô vuông được bảo vệ giữa hai quân Xe.",
      "en": "Moving a piece between two opponent pieces to leave one or both opponent pieces undefended, such as a knight on a defended square between two rooks."
    }
  },
  "intermezzo": {
    "name": {
      "vi": "Xen giữa",
      "en": "Intermezzo"
    },
    "desc": {
      "vi": "Thay vì chơi nước đi dự kiến, trước tiên hãy xen vào một nước đi khác gây ra mối đe dọa ngay lập tức mà đối thủ phải đáp trả. Còn được gọi là \"Zwischenzug\" hoặc \"Ở giữa\".",
      "en": "Instead of playing the expected move, first interpose another move posing an immediate threat that the opponent must answer. Also known as \"Zwischenzug\" or \"In between\"."
    }
  },
  "quietMove": {
    "name": {
      "vi": "Nước đi tĩnh lặng",
      "en": "Quiet move"
    },
    "desc": {
      "vi": "Một nước cờ không chiếu hay ăn quân của đối phương, nhưng lại tạo ra một sự đe dọa không thể tránh khỏi cho một nước đi sau.",
      "en": "A move that does not check, capture, or create an immediate threat to capture. Instead, it prepares a hidden and unavoidable threat for a later move."
    }
  },
  "xRayAttack": {
    "name": {
      "vi": "Đòn Tia X",
      "en": "X-Ray attack"
    },
    "desc": {
      "vi": "Một quân cờ tấn công hoặc phòng thủ một ô sau một quân cờ khác của đối phương.",
      "en": "A piece attacks or defends a square, through an enemy piece."
    }
  },
  "zugzwang": {
    "name": {
      "vi": "Cưỡng ép",
      "en": "Zugzwang"
    },
    "desc": {
      "vi": "Đối phương bị giới hạn các nước mà họ có thể đi và tất cả các nước đi ấy đều hại họ.",
      "en": "The opponent is limited in the moves they can make, and all moves worsen their position."
    }
  },
  "mate": {
    "name": {
      "vi": "Chiếu hết",
      "en": "Checkmate"
    },
    "desc": {
      "vi": "Chiến thắng ván cờ với phong cách.",
      "en": "Win the game with style."
    }
  },
  "mateIn1": {
    "name": {
      "vi": "Chiếu hết trong 1 nước",
      "en": "Mate in 1"
    },
    "desc": {
      "vi": "Chiếu hết trong một nước cờ.",
      "en": "Deliver checkmate in one move."
    }
  },
  "mateIn2": {
    "name": {
      "vi": "Chiếu hết trong 2 nước",
      "en": "Mate in 2"
    },
    "desc": {
      "vi": "Chiếu hết trong hai nước cờ.",
      "en": "Deliver checkmate in two moves."
    }
  },
  "mateIn3": {
    "name": {
      "vi": "Chiếu hết trong 3 nước",
      "en": "Mate in 3"
    },
    "desc": {
      "vi": "Chiếu hết trong ba nước cờ.",
      "en": "Deliver checkmate in three moves."
    }
  },
  "mateIn4": {
    "name": {
      "vi": "Chiếu hết trong 4 nước",
      "en": "Mate in 4"
    },
    "desc": {
      "vi": "Chiếu hết trong bốn nước cờ.",
      "en": "Deliver checkmate in four moves."
    }
  },
  "mateIn5": {
    "name": {
      "vi": "Chiếu hết trong 5 nước hoặc hơn",
      "en": "Mate in 5 or more"
    },
    "desc": {
      "vi": "Tìm ra một chuỗi dài các nước cờ dẫn đến chiếu hết.",
      "en": "Figure out a long mating sequence."
    }
  },
  "anastasiaMate": {
    "name": {
      "vi": "Chiếu hết kiểu Anastasia",
      "en": "Anastasia's mate"
    },
    "desc": {
      "vi": "Một quân mã phối hợp cùng quân xe hoặc quân hậu để bẫy quân vua đối phương vào thế kẹp giữa cạnh bàn cờ và một quân khác.",
      "en": "A knight and rook or queen team up to trap the opposing king between the side of the board and a friendly piece."
    }
  },
  "arabianMate": {
    "name": {
      "vi": "Chiếu hết kiểu Ả Rập",
      "en": "Arabian mate"
    },
    "desc": {
      "vi": "Một Mã và một Xe hợp sức để bẫy vua đối phương trên một góc của bàn cờ.",
      "en": "A knight and a rook team up to trap the opposing king on a corner of the board."
    }
  },
  "backRankMate": {
    "name": {
      "vi": "Chiếu hết hàng cuối",
      "en": "Back rank mate"
    },
    "desc": {
      "vi": "Chiếu hết trên hàng cuối, khi vua bị mắc kẹt bởi chính quân của nó.",
      "en": "Checkmate the king on the home rank, when it is trapped there by its own pieces."
    }
  },
  "balestraMate": {
    "name": {
      "vi": "Chiếu hết kiểu Nỏ thần",
      "en": "Balestra mate"
    },
    "desc": {
      "vi": "Một tượng đưa ra nước chiếu hết, trong khi một hậu chặn các ô thoát còn lại",
      "en": "A bishop delivers the checkmate, while a queen blocks the remaining escape squares"
    }
  },
  "blindSwineMate": {
    "name": {
      "vi": "Chiếu hết kiểu Chú lợn mù",
      "en": "Blind Swine mate"
    },
    "desc": {
      "vi": "Hai quân xe cùng nhau chiếu hết vua trong một vùng có kích thước 2 x 2.",
      "en": "Two rooks team up to mate the king in an area of 2 by 2 squares."
    }
  },
  "bodenMate": {
    "name": {
      "vi": "Chiếu hết kiểu Boden",
      "en": "Boden's mate"
    },
    "desc": {
      "vi": "Hai quân Tượng tấn công trên các đường chéo chéo nhau chiếu hết quân vua bị kẹt bởi đồng đội của nó.",
      "en": "Two attacking bishops on criss-crossing diagonals deliver mate to a king obstructed by friendly pieces."
    }
  },
  "cornerMate": {
    "name": {
      "vi": "Góc chiếu hết chết chóc",
      "en": "Corner mate"
    },
    "desc": {
      "vi": "Dồn vua vào góc bàn cờ bằng quân xe hoặc quân hậu, rồi dùng quân mã để chiếu hết.",
      "en": "Confine the king to the corner using a rook or queen, and use a knight to deliver the checkmate."
    }
  },
  "doubleBishopMate": {
    "name": {
      "vi": "Chiếu hết bằng cặp Tượng",
      "en": "Double bishop mate"
    },
    "desc": {
      "vi": "Hai quân Tượng tấn công trên các đường chéo liền kề chiếu hết một quân vua bị cản trở bởi quân cờ.",
      "en": "Two attacking bishops on adjacent diagonals deliver mate to a king obstructed by friendly pieces."
    }
  },
  "dovetailMate": {
    "name": {
      "vi": "Chiếu hết kiểu đuôi chim bồ câu",
      "en": "Dovetail mate"
    },
    "desc": {
      "vi": "Một Hậu chiếu hết vua ở ô liền kề, trong khi hai ô trốn thoát duy nhất của vua đã bị chặn bởi quân đồng minh.",
      "en": "A queen delivers mate to an adjacent king, whose only two escape squares are obstructed by friendly pieces."
    }
  },
  "epauletteMate": {
    "name": {
      "vi": "Chiếu hết kiểu cầu vai",
      "en": "Epaulette mate"
    },
    "desc": {
      "vi": "Hai ô trốn thoát liền kề của vua bị chiếu bị các quân cờ khác chiếm kiểm soát.",
      "en": "Two adjacent escape squares for a checked king are occupied by other pieces."
    }
  },
  "hookMate": {
    "name": {
      "vi": "Chiếu hết kiểu móc",
      "en": "Hook mate"
    },
    "desc": {
      "vi": "Chiếu hết bằng quân xe, mã và tốt, trong đó quân tốt của đối phương cản đường thoát của vua.",
      "en": "Checkmate using a rook, knight, and pawn, where an opposing pawn blocks the king's escape."
    }
  },
  "killBoxMate": {
    "name": {
      "vi": "Hộp chết chiếu hết",
      "en": "Kill box mate"
    },
    "desc": {
      "vi": "Một quân xe ở cạnh vua địch và được hỗ trợ bởi quân hậu cũng chặn các ô trốn thoát của vua địch. Xe và hậu bắt vua địch trong ô \"kill box\" chết chóc 3 x 3.",
      "en": "A rook is next to the enemy king and supported by a queen that also blocks the king's escape squares. The rook and the queen catch the enemy king in a 3 by 3 \"kill box\"."
    }
  },
  "pillsburysMate": {
    "name": {
      "vi": "Chiếu hết kiểu Pillsbury",
      "en": "Pillsbury's mate"
    },
    "desc": {
      "vi": "Quân xe chiếu hết vua, trong khi quân tượng giúp kìm hãm vua.",
      "en": "A rook delivers checkmate to the king, while a bishop helps confine it."
    }
  },
  "morphysMate": {
    "name": {
      "vi": "Chiếu hết kiểu Morphy",
      "en": "Morphy's mate"
    },
    "desc": {
      "vi": "Quân tượng chiếu hết vua, trong khi quân xe giúp kìm hãm vua.",
      "en": "A bishop delivers checkmate to the king, while a rook helps confine it."
    }
  },
  "operaMate": {
    "name": {
      "vi": "Chiếu hết kiểu Opera",
      "en": "Opera mate"
    },
    "desc": {
      "vi": "Dùng quân xe chiếu vua và dùng quân tượng để bảo vệ quân xe.",
      "en": "Check the king with a rook and use a bishop to defend the rook."
    }
  },
  "swallowstailMate": {
    "name": {
      "vi": "Chiếu hết kiểu đuôi chim én",
      "en": "Swallow's tail mate"
    },
    "desc": {
      "vi": "Một kiểu chiếu tướng có hình dáng trực quan giống đuôi chim én, tương tự như hình chữ V.",
      "en": "A checkmate pattern that visually resembles the appearance of a swallow’s tail, similar to a V shape."
    }
  },
  "triangleMate": {
    "name": {
      "vi": "Chiếu hết kiểu tam giác",
      "en": "Triangle mate"
    },
    "desc": {
      "vi": "Quân hậu và quân xe, cách quân vua của đối phương một ô, nằm trên cùng một hàng, cách nhau một ô, tạo thành một hình tam giác.",
      "en": "The queen and rook, one square away from the enemy king, are on the same rank or file, separated by one square, forming a triangle."
    }
  },
  "vukovicMate": {
    "name": {
      "vi": "Chiếu hết kiểu Vukovic",
      "en": "Vuković mate"
    },
    "desc": {
      "vi": "Một quân xe và mã hợp tác với vua. Quân xe thực hiện chiếu hết trong khi được hỗ trợ bởi quân thứ ba, và quân mã được sử dụng để chặn các ô thoát hiểm của vua.",
      "en": "A rook and knight team up to mate the king. The rook delivers mate while supported by a third piece, and the knight is used to block the king's escape squares."
    }
  },
  "smotheredMate": {
    "name": {
      "vi": "Chiếu hết kiểu kẹt",
      "en": "Smothered mate"
    },
    "desc": {
      "vi": "Một nước chiếu hết với quân mã mà trong đó vua đối phương không thể di chuyển vì bị bao vây bởi chính các quân cờ khác của họ.",
      "en": "A checkmate delivered by a knight in which the mated king is unable to move because it is surrounded (or smothered) by its own pieces."
    }
  },
  "castling": {
    "name": {
      "vi": "Nhập thành",
      "en": "Castling"
    },
    "desc": {
      "vi": "Chuyển quân vua đến vị trí an toàn và triển khai quân xe để tấn công.",
      "en": "Bring the king to safety, and deploy the rook for attack."
    }
  },
  "enPassant": {
    "name": {
      "vi": "Bắt tốt qua đường",
      "en": "En passant"
    },
    "desc": {
      "vi": "Một chiến thuật sử dụng luật bắt tốt qua đường, trong đó một quân tốt có thể bắt quân tốt đối phương vừa di chuyển đến bên cạnh nó bằng nước đi hai ô đầu tiên.",
      "en": "A tactic involving the en passant rule, where a pawn can capture an opposing pawn that has just moved next to it with its initial two-square move."
    }
  },
  "promotion": {
    "name": {
      "vi": "Phong cấp",
      "en": "Promotion"
    },
    "desc": {
      "vi": "Phong cấp một trong những quân tốt của bạn thành quân hậu, quân xe hoặc quân nhẹ khác.",
      "en": "Promote one of your pawns to a queen, rook or minor piece."
    }
  },
  "underPromotion": {
    "name": {
      "vi": "Phong cấp thấp",
      "en": "Underpromotion"
    },
    "desc": {
      "vi": "Phong cấp thành mã, tượng hoặc xe.",
      "en": "Promotion to a knight, bishop, or rook."
    }
  },
  "equality": {
    "name": {
      "vi": "Cân bằng",
      "en": "Equality"
    },
    "desc": {
      "vi": "Lật kèo từ một thế cờ thua và giành được một thế trận hòa hoặc cân bằng. (đánh giá ≤ 200cp)",
      "en": "Come back from a losing position, and secure a draw or a balanced position. (eval ≤ 200cp)"
    }
  },
  "advantage": {
    "name": {
      "vi": "Lợi thế",
      "en": "Advantage"
    },
    "desc": {
      "vi": "Tận dụng cơ hội của bạn để chiếm lấy lợi thế quyết định. (200cp ≤ đánh giá ≤ 600cp)",
      "en": "Seize your chance to get a decisive advantage. (200cp ≤ eval ≤ 600cp)"
    }
  },
  "crushing": {
    "name": {
      "vi": "Áp đảo",
      "en": "Crushing"
    },
    "desc": {
      "vi": "Phát hiện sai lầm nghiêm trọng của đối phương để giành được lợi thế áp đảo. (đánh giá ≥ 600cp)",
      "en": "Spot the opponent blunder to obtain a crushing advantage. (eval ≥ 600cp)"
    }
  },
  "oneMove": {
    "name": {
      "vi": "Thử thách một nước",
      "en": "One-move challenge"
    },
    "desc": {
      "vi": "Thử thách mà chỉ có một nước đi.",
      "en": "A challenge that is only one move long."
    }
  },
  "short": {
    "name": {
      "vi": "Thử thách ngắn",
      "en": "Short challenge"
    },
    "desc": {
      "vi": "Thắng trong hai nước cờ.",
      "en": "Two moves to win."
    }
  },
  "long": {
    "name": {
      "vi": "Thử thách dài",
      "en": "Long challenge"
    },
    "desc": {
      "vi": "Thắng trong ba nước cờ.",
      "en": "Three moves to win."
    }
  },
  "veryLong": {
    "name": {
      "vi": "Thử thách rất dài",
      "en": "Very long challenge"
    },
    "desc": {
      "vi": "Bốn nước cờ hoặc hơn để chiến thắng.",
      "en": "Four moves or more to win."
    }
  },
  "master": {
    "name": {
      "vi": "Ván đấu cao cấp",
      "en": "Master games"
    },
    "desc": {
      "vi": "Thử thách từ các ván đấu của người có danh hiệu.",
      "en": "Challenges from games played by titled players."
    }
  },
  "masterVsMaster": {
    "name": {
      "vi": "Ván đấu giữa 2 kiện tướng",
      "en": "Master vs Master games"
    },
    "desc": {
      "vi": "Thử thách từ các ván đấu giữa hai kiện tướng.",
      "en": "Challenges from games between two titled players."
    }
  },
  "superGM": {
    "name": {
      "vi": "Các ván đấu từ Siêu Đại Kiện Tướng",
      "en": "Super GM games"
    },
    "desc": {
      "vi": "Thử thách từ những ván đấu đã được chơi bởi những kỳ thủ giỏi nhất trên thế giới.",
      "en": "Challenges from games played by the best players in the world."
    }
  }
};

export const PUZZLE_THEME_CATEGORIES = [
  {
    "key": "recommended",
    "name": {
      "vi": "Được đề xuất",
      "en": "Recommended"
    },
    "themes": [
      "mix"
    ]
  },
  {
    "key": "phases",
    "name": {
      "vi": "Giai đoạn",
      "en": "Phases"
    },
    "themes": [
      "opening",
      "middlegame",
      "endgame",
      "rookEndgame",
      "bishopEndgame",
      "pawnEndgame",
      "knightEndgame",
      "queenEndgame",
      "queenRookEndgame"
    ]
  },
  {
    "key": "motifs",
    "name": {
      "vi": "Các đòn chiến thuật",
      "en": "Motifs"
    },
    "themes": [
      "advancedPawn",
      "attackingF2F7",
      "capturingDefender",
      "discoveredAttack",
      "doubleCheck",
      "exposedKing",
      "fork",
      "hangingPiece",
      "kingsideAttack",
      "pin",
      "queensideAttack",
      "sacrifice",
      "skewer",
      "trappedPiece"
    ]
  },
  {
    "key": "advanced",
    "name": {
      "vi": "Nâng cao",
      "en": "Advanced"
    },
    "themes": [
      "attraction",
      "clearance",
      "collinearMove",
      "discoveredCheck",
      "defensiveMove",
      "deflection",
      "interference",
      "intermezzo",
      "quietMove",
      "xRayAttack",
      "zugzwang"
    ]
  },
  {
    "key": "mates",
    "name": {
      "vi": "Chiếu hết",
      "en": "Mates"
    },
    "themes": [
      "mate",
      "mateIn1",
      "mateIn2",
      "mateIn3",
      "mateIn4",
      "mateIn5"
    ]
  },
  {
    "key": "mateThemes",
    "name": {
      "vi": "Chủ đề chiếu hết",
      "en": "Mate themes"
    },
    "themes": [
      "anastasiaMate",
      "arabianMate",
      "backRankMate",
      "balestraMate",
      "blindSwineMate",
      "bodenMate",
      "cornerMate",
      "doubleBishopMate",
      "dovetailMate",
      "epauletteMate",
      "hookMate",
      "killBoxMate",
      "pillsburysMate",
      "morphysMate",
      "operaMate",
      "swallowstailMate",
      "triangleMate",
      "vukovicMate",
      "smotheredMate"
    ]
  },
  {
    "key": "specialMoves",
    "name": {
      "vi": "Các nước cờ đặc biệt",
      "en": "Special moves"
    },
    "themes": [
      "castling",
      "enPassant",
      "promotion",
      "underPromotion"
    ]
  },
  {
    "key": "goals",
    "name": {
      "vi": "Mục tiêu",
      "en": "Goals"
    },
    "themes": [
      "equality",
      "advantage",
      "crushing",
      "mate"
    ]
  },
  {
    "key": "lengths",
    "name": {
      "vi": "Thời lượng",
      "en": "Lengths"
    },
    "themes": [
      "oneMove",
      "short",
      "long",
      "veryLong"
    ]
  },
  {
    "key": "origin",
    "name": {
      "vi": "Nguồn từ",
      "en": "Origin"
    },
    "themes": [
      "master",
      "masterVsMaster",
      "superGM"
    ]
  }
];

/** Icons copied from lila (public/images/puzzle-themes); "mate in N" uses the mate icon, as there. */
export const puzzleThemeIcon = key => {
  const file = !PUZZLE_THEMES[key] ? 'mix' : key.startsWith('mateIn') ? 'mate' : key;
  return `/assets/puzzle-themes/${file}.svg`;
};

/**
 * Checkmate puzzle sets linked into "Bài tập cờ vua" levels (#/exercises/:levelKey/puzzles).
 * `mateIn2` is split 50/50 by Elo (lower half -> pawn, upper half -> bishop) with zero overlap.
 */
export const LEVEL_PUZZLE_SETS = Object.freeze({
  basics: Object.freeze({
    levelKey: 'basics',
    theme: 'mateIn1',
    half: '',
    name: Object.freeze({ vi: 'Chiếu hết trong 1 nước', en: 'Mate in 1' }),
    desc: Object.freeze({ vi: 'Chiếu hết trong một nước cờ.', en: 'Deliver checkmate in one move.' }),
  }),
  pawn: Object.freeze({
    levelKey: 'pawn',
    theme: 'mateIn2',
    half: 'lower',
    name: Object.freeze({ vi: 'Chiếu hết trong 2 nước (Phần 1)', en: 'Mate in 2 (Part 1)' }),
    desc: Object.freeze({
      vi: 'Chiếu hết trong hai nước cờ — 1/2 bài tập dễ hơn (theo Elo).',
      en: 'Deliver checkmate in two moves — easier half (by rating).',
    }),
  }),
  bishop: Object.freeze({
    levelKey: 'bishop',
    theme: 'mateIn2',
    half: 'upper',
    name: Object.freeze({ vi: 'Chiếu hết trong 2 nước (Phần 2)', en: 'Mate in 2 (Part 2)' }),
    desc: Object.freeze({
      vi: 'Chiếu hết trong hai nước cờ — 1/2 bài tập khó hơn (theo Elo).',
      en: 'Deliver checkmate in two moves — harder half (by rating).',
    }),
  }),
  knight: Object.freeze({
    levelKey: 'knight',
    theme: 'mateIn3',
    half: '',
    name: Object.freeze({ vi: 'Chiếu hết trong 3 nước', en: 'Mate in 3' }),
    desc: Object.freeze({ vi: 'Chiếu hết trong ba nước cờ.', en: 'Deliver checkmate in three moves.' }),
  }),
  rook: Object.freeze({
    levelKey: 'rook',
    theme: 'mateIn4',
    half: '',
    name: Object.freeze({ vi: 'Chiếu hết trong 4 nước', en: 'Mate in 4' }),
    desc: Object.freeze({ vi: 'Chiếu hết trong bốn nước cờ.', en: 'Deliver checkmate in four moves.' }),
  }),
  queen: Object.freeze({
    levelKey: 'queen',
    theme: 'mateIn5',
    half: '',
    name: Object.freeze({ vi: 'Chiếu hết trong 5 nước hoặc hơn', en: 'Mate in 5 or more' }),
    desc: Object.freeze({
      vi: 'Tìm ra một chuỗi dài các nước cờ dẫn đến chiếu hết.',
      en: 'Figure out a long mating sequence.',
    }),
  }),
});

/**
 * Lichess theme puzzle sets shown on a "Giáo trình" level page (#/curriculum/:levelKey/puzzles).
 * Unlike LEVEL_PUZZLE_SETS these are the whole theme, exactly as in "Hành trình kì thủ" (#/learn/puzzles).
 */
export const CURRICULUM_PUZZLE_SETS = Object.freeze({
  pawn: Object.freeze({
    levelKey: 'pawn',
    theme: 'mateIn2',
    name: Object.freeze({ vi: 'Thử thách: Chiếu hết trong 2 nước', en: 'Challenges: Mate in 2' }),
    desc: Object.freeze({
      vi: 'Toàn bộ thử thách chiếu hết trong hai nước từ "Hành trình kì thủ".',
      en: "Every mate-in-two challenge from the Chess Player's Journey.",
    }),
  }),
});

export function getCurriculumPuzzleSet(levelKey) {
  return CURRICULUM_PUZZLE_SETS[String(levelKey || '').trim()] || null;
}

export function curriculumPuzzlePlayHref(levelKey) {
  return `/curriculum/${encodeURIComponent(String(levelKey || '').trim())}/puzzles`;
}

export function getLevelPuzzleSet(levelKey) {
  return LEVEL_PUZZLE_SETS[String(levelKey || '').trim()] || null;
}

export function levelPuzzlePlayHref(levelKey) {
  return `/exercises/${encodeURIComponent(String(levelKey || '').trim())}/puzzles`;
}

export function levelPuzzleChapterId(levelKey) {
  return `${String(levelKey || '').trim()}_ch_puzzles`;
}

export function isPuzzleChapter(chapter) {
  return Boolean(chapter && (chapter.kind === 'puzzles' || chapter.puzzleSetKey));
}

export function getPuzzleChapterSet(chapter, fallbackLevelKey = '') {
  if (!isPuzzleChapter(chapter)) return null;
  return getLevelPuzzleSet(chapter.puzzleSetKey || fallbackLevelKey);
}

export function buildDefaultPuzzleChapter(levelKey) {
  const set = getLevelPuzzleSet(levelKey);
  if (!set) return null;
  return {
    id: levelPuzzleChapterId(set.levelKey),
    kind: 'puzzles',
    puzzleSetKey: set.levelKey,
    title: { vi: set.name.vi, en: set.name.en },
    description: { vi: set.desc.vi, en: set.desc.en },
    iconImg: puzzleThemeIcon(set.theme),
  };
}

export const EDITABLE_PUZZLE_THEMES = Object.freeze(Object.keys(PUZZLE_THEMES).filter(t => t !== 'mix'));
export const EDITABLE_THEME_CATEGORIES = Object.freeze(PUZZLE_THEME_CATEGORIES.filter(c => c.key !== 'recommended'));
