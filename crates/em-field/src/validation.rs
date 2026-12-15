use super::*;
use std::f64::consts::PI;

fn square(n: usize, strip: bool) -> Grid {
    let edges = (0..=n)
        .map(|i| {
            let u = i as f64 / n as f64;
            if strip {
                20. * u - 10.
            } else {
                1000. * u
            }
        })
        .collect::<Vec<_>>();
    Grid {
        polar: false,
        x: edges.clone(),
        y: edges,
        tags: vec![0; n * n],
        mu: vec![1.],
        side_only: strip,
        angle_deg: 0.,
        stack_mm: 1.,
    }
}

#[test]
fn strip_matches_analytic_and_independent_samples() {
    let n = 80;
    let mut engine = Engine::default();
    let field = engine.solve(&square(n, true), &[400.]).unwrap();
    let mesh = &engine.prepared.as_ref().unwrap().mesh;
    assert!(field.residual < 1e-8);
    let mut count = 0;
    for line in include_str!("../../../tests/fixtures/femm-strip-4.2.csv")
        .lines()
        .skip(1)
    {
        let z: Vec<f64> = line.split(',').map(|s| s.parse().unwrap()).collect();
        let x = z[0] * 1e-3;
        let i = n / 2 * (n + 1) + ((z[0] + 10.) * n as f64 / 20.).round() as usize;
        let by = -(field.az[i + 1] - field.az[i - 1]) / (mesh.xy[i + 1][0] - mesh.xy[i - 1][0]);
        let exact = MU0 * 1e6;
        println!("x={} mm  Az={} Wb/m  By={} T", z[0], field.az[i], by);
        assert!((by - exact * x).abs() < 1e-10);
        assert!((field.az[i] - 0.5 * exact * (1e-4 - x * x)).abs() < 1e-12);
        assert!((field.az[i] - z[1]).abs() < 1e-8 && (by - z[3]).abs() < 3e-5);
        count += 1;
    }
    assert_eq!(count, 9);
}

fn manufactured(n: usize) -> [f64; 2] {
    let mut grid = square(n, false);
    let f = |u: usize| (PI * (u as f64 + 0.5) / n as f64).sin();
    grid.mu = vec![1.; n * n];
    grid.tags = (0..n as u32 * n as u32).collect();
    let source: Vec<f64> = (0..n * n)
        .map(|i| 2. * PI * PI * f(i % n) * f(i / n) / MU0 / (n * n) as f64)
        .collect();
    let mut engine = Engine::default();
    let field = engine.solve(&grid, &source).unwrap();
    let mesh = &engine.prepared.as_ref().unwrap().mesh;
    let mut error = [0.; 2];
    for (e, t) in mesh.tri.iter().enumerate() {
        for peak in 0..3 {
            let (mut x, mut y, mut az) = (0., 0., 0.);
            for (k, &i) in t.iter().enumerate() {
                let w = if k == peak { 4. / 6. } else { 1. / 6. };
                x += w * mesh.xy[i as usize][0] * PI;
                y += w * mesh.xy[i as usize][1] * PI;
                az += w * field.az[i as usize];
            }
            let dx = PI * x.sin() * y.cos() - field.b[e][0];
            let dy = -PI * x.cos() * y.sin() - field.b[e][1];
            let da = x.sin() * y.sin() - az;
            error[0] += da * da * mesh.area[e] / 3.;
            error[1] += (dx * dx + dy * dy) * mesh.area[e] / 3.;
        }
    }
    error.map(f64::sqrt)
}

#[test]
fn p1_convergence_orders() {
    let mut previous = manufactured(8);
    for n in [16, 32, 64] {
        let current = manufactured(n);
        let a = (previous[0] / current[0]).log2();
        let b = (previous[1] / current[1]).log2();
        println!("n={n} L2={current:?} orders={a:.4},{b:.4}");
        assert!((a - 2.).abs() < 0.1 && (b - 1.).abs() < 0.1);
        previous = current;
    }
}

#[test]
fn cache_is_only_for_the_same_linear_operator() {
    let mut engine = Engine::default();
    let mut grid = square(10, false);
    let first = engine.solve(&grid, &[1.]).unwrap();
    let second = engine.solve(&grid, &[-2.]).unwrap();
    assert!(!first.reused && second.reused);
    assert!(first
        .az
        .iter()
        .zip(second.az)
        .all(|(a, b)| (-2. * a - b).abs() < 1e-13));
    let zero = engine.solve(&grid, &[0.]).unwrap();
    assert_eq!(zero.residual, 0.);
    assert!(zero.b.iter().all(|v| *v == [0., 0.]));
    grid.mu[0] = 20.;
    assert!(!engine.solve(&grid, &[1.]).unwrap().reused);
    grid.x[1] += 0.2;
    assert!(!engine.solve(&grid, &[1.]).unwrap().reused);
    grid.side_only = true;
    assert!(!engine.solve(&grid, &[1.]).unwrap().reused);
    assert!(!engine.solve(&square(11, true), &[1.]).unwrap().reused);
    assert!(engine.solve(&grid, &[]).is_err());
    assert!(engine.solve(&grid, &[f64::NAN]).is_err());
    grid.mu[0] = 0.;
    assert!(engine.solve(&grid, &[1.]).is_err());
    grid.mu[0] = 20.;
    grid.x[1] = grid.x[0];
    assert!(engine.solve(&grid, &[1.]).is_err());
}
