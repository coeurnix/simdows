import java.awt.*;
import java.awt.event.*;
import java.util.*;
import javax.swing.*;

/** Click anywhere to launch a firework. Change something, then press Run again! */
public class Fireworks extends JPanel implements ActionListener {

	static class Spark {
		double x, y, vx, vy, life = 1;
		Color color;

		Spark(double x, double y, double angle, double speed, Color color) {
			this.x = x;
			this.y = y;
			this.vx = Math.cos(angle) * speed;
			this.vy = Math.sin(angle) * speed;
			this.color = color;
		}

		boolean step() {
			x += vx;
			y += vy;
			vx *= 0.98;
			vy = vy * 0.98 + 0.05;
			return (life -= 0.012) > 0;
		}
	}

	final java.util.List<Spark> sparks = new ArrayList<Spark>();
	final Random random = new Random();

	Fireworks() {
		setPreferredSize(new Dimension(560, 380));
		setBackground(new Color(12, 10, 34));
		addMouseListener(new MouseAdapter() {
			public void mousePressed(MouseEvent e) {
				explode(e.getX(), e.getY());
			}
		});
		new javax.swing.Timer(20, this).start();
	}

	void explode(int x, int y) {
		float hue = random.nextFloat();
		for (int i = 0; i < 90; i++) {
			Color c = Color.getHSBColor(hue + random.nextFloat() * 0.12f, 0.7f, 1f);
			sparks.add(new Spark(x, y, random.nextDouble() * 2 * Math.PI, 1 + random.nextDouble() * 4, c));
		}
	}

	public void actionPerformed(ActionEvent e) {
		if (getWidth() > 200 && random.nextInt(45) == 0)
			explode(60 + random.nextInt(getWidth() - 120), 50 + random.nextInt(getHeight() / 2));
		for (Iterator<Spark> it = sparks.iterator(); it.hasNext();)
			if (!it.next().step())
				it.remove();
		repaint();
	}

	protected void paintComponent(Graphics g) {
		super.paintComponent(g);
		Graphics2D g2 = (Graphics2D) g;
		for (Spark s : sparks) {
			g2.setColor(new Color(s.color.getRed(), s.color.getGreen(), s.color.getBlue(), (int) (255 * s.life)));
			g2.fillOval((int) s.x - 2, (int) s.y - 2, 5, 5);
		}
		g2.setColor(Color.WHITE);
		g2.drawString("Hello from Java " + System.getProperty("java.version") + ", in your browser", 14, 24);
	}

	public static void main(String[] args) {
		System.out.println("Hello from Eclipse!");
		JFrame frame = new JFrame("Fireworks");
		frame.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
		frame.add(new Fireworks());
		frame.pack();
		frame.setLocation(560, 300);
		frame.setVisible(true);
	}
}
